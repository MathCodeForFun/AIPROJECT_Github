import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Signs people into the website with GitHub. Netlify runs this, because the OAuth app's secret can't be in the page.
 * Handoff asks for no access to repositories, and drops GitHub's token once it has read the username.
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
const sign = (text: string, secret: string) => createHmac("sha256", secret).update(`handoff-session:${text}`).digest("hex");

function makeSession(user: string, secret: string) {
  const text = Buffer.from(JSON.stringify({ user, until: Date.now() + SESSION_SECONDS * 1000 })).toString("base64url");
  return `${text}.${sign(text, secret)}`;
}

function readSession(value: string | undefined, secret: string): string | undefined {
  const [text, signature] = /^([\w-]+)\.([0-9a-f]{64})$/.exec(value ?? "")?.slice(1) ?? [];
  if (!text || !same(signature, sign(text, secret))) return undefined;
  const { user, until } = JSON.parse(Buffer.from(text, "base64url").toString());
  return until > Date.now() ? user : undefined;
}

/** Swaps the code GitHub sent back for a token, and uses that once to ask who it belongs to. */
async function whoSignedIn(code: string, verifier: string, redirect: string, id: string, secret: string): Promise<string> {
  const token = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify({ client_id: id, client_secret: secret, code, redirect_uri: redirect, code_verifier: verifier }),
    signal: AbortSignal.timeout(4000),
  });
  const { access_token, error } = (await token.json()) as { access_token?: string; error?: string };
  if (!access_token) throw new Error(`GitHub gave no token: ${error ?? token.status}`);
  const profile = await fetch("https://api.github.com/user", {
    headers: { authorization: `Bearer ${access_token}`, accept: "application/vnd.github+json", "user-agent": "Handoff" },
    signal: AbortSignal.timeout(4000),
  });
  const { login } = (await profile.json()) as { login?: unknown };
  if (!profile.ok || typeof login !== "string") throw new Error(`GitHub didn't say who signed in: ${profile.status}`);
  return login;
}

export default async function auth(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const { GITHUB_CLIENT_ID: id, GITHUB_CLIENT_SECRET: secret } = process.env;
  const redirect = `${url.origin}/auth/callback`;
  const home = (problem?: string, cookies?: string[]) => answer(302, { location: problem ? `/?sign-in=${problem}` : "/" }, cookies);

  switch (`${request.method} ${url.pathname}`) {
    case "GET /auth/me":
      return answer(200, { "content-type": "application/json" }, [], { ready: !!(id && secret), user: secret && readSession(readCookie(request, SESSION), secret) });

    case "GET /auth/login": {
      if (!id || !secret) return home("setup");
      const [state, verifier] = [randomBytes(32).toString("base64url"), randomBytes(32).toString("base64url")];
      const query = new URLSearchParams({
        client_id: id,
        redirect_uri: redirect,
        state,
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        code_challenge_method: "S256",
      });
      return answer(302, { location: `https://github.com/login/oauth/authorize?${query}` }, [cookie(PENDING, `${state}.${verifier}`, PENDING_SECONDS)]);
    }

    case "GET /auth/callback": {
      const done = cookie(PENDING, "", 0);
      if (!id || !secret) return home("setup", [done]);
      const [state, verifier] = (readCookie(request, PENDING) ?? "").split(".");
      // Only finish a sign-in that this browser started.
      if (!state || !verifier || !same(state, url.searchParams.get("state") ?? "")) return home("failed", [done]);
      const code = url.searchParams.get("code");
      if (!code) return home(url.searchParams.get("error") === "access_denied" ? "cancelled" : "failed", [done]);
      try {
        const user = await whoSignedIn(code, verifier, redirect, id, secret);
        return home(undefined, [done, cookie(SESSION, makeSession(user, secret), SESSION_SECONDS)]);
      } catch (error) {
        console.error((error as Error).message); // Shown in Netlify's function log.
        return home("failed", [done]);
      }
    }

    case "POST /auth/logout":
      if (request.headers.get("origin") !== url.origin) return answer(403, {});
      return answer(204, {}, [cookie(SESSION, "", 0)]);
  }
  return answer(404, {});
}
