import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Signs people into the website with GitHub. Netlify runs this, because the OAuth app's secret can't be in the page.
 * A plain sign-in only reads the username, and GitHub's token is then dropped. It is kept only for people who allow
 * Handoff to edit their repositories.
 */
export const config = { path: "/auth/*" };

// Browsers only accept a "__Host-" cookie over a secure connection, and only send it back to this exact site.
const SESSION = "__Host-handoff";
const PENDING = "__Host-handoff-pending";
const SESSION_SECONDS = 30 * 24 * 60 * 60;
const PENDING_SECONDS = 10 * 60;

const cookie = (name: string, value: string, seconds: number) => `${name}=${value}; Path=/; Max-Age=${seconds}; Secure; HttpOnly; SameSite=Lax`;

function readCookie(request: Request, name: string) {
  const found = (request.headers.get("cookie") ?? "").split(/;\s*/).find((part) => part.startsWith(`${name}=`));
  return found?.slice(name.length + 1);
}

function answer(status: number, headers: Record<string, string>, cookies: string[] = [], body?: unknown) {
  const all = new Headers({ "cache-control": "no-store", ...headers });
  for (const value of cookies) all.append("set-cookie", value);
  return new Response(body === undefined ? null : JSON.stringify(body), { status, headers: all });
}

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

interface Account {
  user: string;
  /** Only for people who allowed Handoff to edit their repositories. */
  token?: string;
}

// The session is encrypted with a key made from the app's secret, so nobody can read or change it in the browser.
const keyFrom = (secret: string) => Buffer.from(hkdfSync("sha256", secret, "", "handoff-session", 32));

function seal(account: Account, secret: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyFrom(secret), iv);
  const text = Buffer.concat([cipher.update(JSON.stringify({ ...account, until: Date.now() + SESSION_SECONDS * 1000 })), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), text]).toString("base64url");
}

function unseal(value: string | undefined, secret: string | undefined): Account | undefined {
  if (!value || !secret) return undefined;
  try {
    const bytes = Buffer.from(value, "base64url");
    const decipher = createDecipheriv("aes-256-gcm", keyFrom(secret), bytes.subarray(0, 12), { authTagLength: 16 });
    decipher.setAuthTag(bytes.subarray(12, 28));
    const { until, ...account } = JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString());
    return until > Date.now() ? account : undefined;
  } catch {
    return undefined; // Changed by someone, or made with an older secret.
  }
}

/** Swaps the code GitHub sent back for a token, and asks who it belongs to. */
async function whoSignedIn(code: string, verifier: string, redirect: string, id: string, secret: string) {
  const answer = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify({ client_id: id, client_secret: secret, code, redirect_uri: redirect, code_verifier: verifier }),
    signal: AbortSignal.timeout(4000),
  });
  const { access_token: token, scope, error } = (await answer.json()) as { access_token?: string; scope?: string; error?: string };
  if (!token) throw new Error(`GitHub gave no token: ${error ?? answer.status}`);
  const profile = await fetch("https://api.github.com/user", {
    headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "user-agent": "Handoff" },
    signal: AbortSignal.timeout(4000),
  });
  const { login: user } = (await profile.json()) as { login?: unknown };
  if (!profile.ok || typeof user !== "string") throw new Error(`GitHub didn't say who signed in: ${profile.status}`);
  return { user, token, canEdit: (scope ?? "").split(/[\s,]+/).includes("repo") };
}

/** Cancels a token on GitHub, so it is useless even if somebody copied it. */
async function cancel(token: string, id: string, secret: string) {
  const { ok, status } = await fetch(`https://api.github.com/applications/${id}/token`, {
    method: "DELETE",
    headers: {
      authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}`,
      accept: "application/vnd.github+json",
      "content-type": "application/json",
      "user-agent": "Handoff",
    },
    body: JSON.stringify({ access_token: token }),
    signal: AbortSignal.timeout(4000),
  });
  if (!ok && status !== 404) throw new Error(`GitHub didn't cancel a token: ${status}`);
}

export default async function auth(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const { GITHUB_CLIENT_ID: id, GITHUB_CLIENT_SECRET: secret } = process.env;
  const redirect = `${url.origin}/auth/callback`;
  const home = (result?: string, cookies?: string[]) => answer(302, { location: result ? `/?sign-in=${result}` : "/" }, cookies);
  const account = unseal(readCookie(request, SESSION), secret);
  // Other websites, and the sandboxed preview of the visitor's own code, must not be able to use these.
  if (request.method === "POST" && request.headers.get("origin") !== url.origin) return answer(403, {});

  switch (`${request.method} ${url.pathname}`) {
    case "GET /auth/me":
      return answer(200, { "content-type": "application/json" }, [], { ready: !!(id && secret), user: account?.user, repos: !!account?.token });

    case "POST /auth/token":
      if (!account?.token) return answer(401, {});
      return answer(200, { "content-type": "application/json" }, [], { token: account.token });

    case "GET /auth/login": {
      if (!id || !secret) return home("setup");
      const repos = url.searchParams.get("access") === "repos";
      const [state, verifier] = [randomBytes(32).toString("base64url"), randomBytes(32).toString("base64url")];
      const query = new URLSearchParams({
        client_id: id,
        redirect_uri: redirect,
        state,
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        code_challenge_method: "S256",
        ...(repos ? { scope: "repo" } : {}),
      });
      return answer(302, { location: `https://github.com/login/oauth/authorize?${query}` }, [cookie(PENDING, `${state}.${verifier}.${repos ? "repos" : ""}`, PENDING_SECONDS)]);
    }

    case "GET /auth/callback": {
      const done = cookie(PENDING, "", 0);
      if (!id || !secret) return home("setup", [done]);
      const [state, verifier, repos] = (readCookie(request, PENDING) ?? "").split(".");
      // Only finish a sign-in that this browser started.
      if (!state || !verifier || !same(state, url.searchParams.get("state") ?? "")) return home("failed", [done]);
      const code = url.searchParams.get("code");
      if (!code) return home(url.searchParams.get("error") === "access_denied" ? "cancelled" : "failed", [done]);
      try {
        const { user, token, canEdit } = await whoSignedIn(code, verifier, redirect, id, secret);
        if (repos && !canEdit) throw new Error("GitHub didn't allow access to repositories");
        return home(repos ? "repos" : undefined, [done, cookie(SESSION, seal(repos ? { user, token } : { user }, secret), SESSION_SECONDS)]);
      } catch (error) {
        console.error((error as Error).message); // Shown in Netlify's function log.
        return home("failed", [done]);
      }
    }

    case "POST /auth/logout":
      if (account?.token && id && secret) await cancel(account.token, id, secret).catch((error) => console.error(error.message));
      return answer(204, {}, [cookie(SESSION, "", 0)]);
  }
  return answer(404, {});
}
