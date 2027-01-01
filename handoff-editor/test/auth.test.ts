import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { afterEach, beforeEach, test } from "node:test";
import auth from "../netlify/functions/auth";

const SITE = "https://handoff.example";
const realFetch = globalThis.fetch;
const realNow = Date.now;
const realError = console.error;
let sent: { url: string; init: RequestInit }[] = [];
let tokenAnswer: object;

beforeEach(() => {
  process.env.GITHUB_CLIENT_ID = "the-id";
  process.env.GITHUB_CLIENT_SECRET = "the-secret";
  sent = [];
  tokenAnswer = { access_token: "the-token" };
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    sent.push({ url, init });
    return Response.json(url.endsWith("/user") ? { login: "someone" } : tokenAnswer);
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  Date.now = realNow;
  console.error = realError;
  delete process.env.GITHUB_CLIENT_ID;
  delete process.env.GITHUB_CLIENT_SECRET;
});

/** A browser's cookies, kept between requests. */
function visitor() {
  const jar = new Map<string, string>();
  return {
    jar,
    async go(path: string, init: RequestInit = {}) {
      const cookie = [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
      const response = await auth(new Request(SITE + path, { ...init, headers: { ...init.headers, cookie } }));
      for (const line of response.headers.getSetCookie()) {
        assert.match(line, /; Path=\/; Max-Age=\d+; Secure; HttpOnly; SameSite=Lax$/);
        const [, name, value] = /^([^=]+)=([^;]*)/.exec(line)!;
        if (line.includes("Max-Age=0;")) jar.delete(name);
        else jar.set(name, value);
      }
      return response;
    },
    async me() {
      return (await this.go("/auth/me")).json();
    },
  };
}

async function start(who: ReturnType<typeof visitor>) {
  const response = await who.go("/auth/login");
  assert.equal(response.status, 302);
  return new URL(response.headers.get("location")!);
}

test("Sign-in: goes to GitHub and back, and remembers only the username", async () => {
  const who = visitor();
  assert.deepEqual(await who.me(), { ready: true });
  const gitHub = await start(who);
  assert.equal(gitHub.origin + gitHub.pathname, "https://github.com/login/oauth/authorize");
  assert.equal(gitHub.searchParams.get("redirect_uri"), `${SITE}/auth/callback`);
  assert.equal(gitHub.searchParams.get("scope"), null);

  const back = await who.go(`/auth/callback?code=c&state=${gitHub.searchParams.get("state")}`);
  assert.equal(back.headers.get("location"), "/");
  const body = JSON.parse(String(sent[0].init.body));
  assert.equal(createHash("sha256").update(body.code_verifier).digest("base64url"), gitHub.searchParams.get("code_challenge"));
  assert.equal(body.client_secret, "the-secret");

  assert.deepEqual(await who.me(), { ready: true, user: "someone" });
  assert.equal(who.jar.size, 1);
  const kept = Buffer.from([...who.jar.values()][0].split(".")[0], "base64url").toString();
  assert.deepEqual(Object.keys(JSON.parse(kept)), ["user", "until"]);
});

test("Sign-in: refuses one that this browser didn't start", async () => {
  const [who, other] = [visitor(), visitor()];
  const state = (await start(other)).searchParams.get("state");
  for (const query of [`code=c&state=${state}`, "code=c", "code=c&state="]) {
    assert.equal((await who.go(`/auth/callback?${query}`)).headers.get("location"), "/?sign-in=failed");
    await start(who);
  }
  assert.equal(sent.length, 0);
  assert.deepEqual(await who.me(), { ready: true });
});

test("Sign-in: a changed or expired session doesn't count", async () => {
  const who = visitor();
  await who.go(`/auth/callback?code=c&state=${(await start(who)).searchParams.get("state")}`);
  const [name, value] = [...who.jar][0];
  const forged = Buffer.from(JSON.stringify({ user: "admin", until: Date.now() + 1e9 })).toString("base64url");
  for (const bad of [`${forged}.${value.split(".")[1]}`, forged, "x.y", ""]) {
    who.jar.set(name, bad);
    assert.deepEqual(await who.me(), { ready: true });
  }
  who.jar.set(name, value);
  assert.equal((await who.me()).user, "someone");
  const later = realNow() + 31 * 24 * 60 * 60 * 1000;
  Date.now = () => later;
  assert.deepEqual(await who.me(), { ready: true });
});

test("Sign-in: explains cancelling, GitHub's errors and missing settings", async () => {
  const who = visitor();
  const back = async (query: string) => (await who.go(`/auth/callback?${query}&state=${(await start(who)).searchParams.get("state")}`)).headers.get("location");
  assert.equal(await back("error=access_denied"), "/?sign-in=cancelled");
  const logged: string[] = [];
  console.error = (text: string) => void logged.push(text);
  tokenAnswer = { error: "incorrect_client_credentials" };
  assert.equal(await back("code=c"), "/?sign-in=failed");
  assert.deepEqual(logged, ["GitHub gave no token: incorrect_client_credentials"]);
  delete process.env.GITHUB_CLIENT_SECRET;
  assert.equal((await who.go("/auth/login")).headers.get("location"), "/?sign-in=setup");
  assert.deepEqual(await who.me(), { ready: false });
});

test("Sign-in: only this site can sign someone out", async () => {
  const who = visitor();
  await who.go(`/auth/callback?code=c&state=${(await start(who)).searchParams.get("state")}`);
  assert.equal((await who.go("/auth/logout", { method: "POST", headers: { origin: "https://elsewhere.example" } })).status, 403);
  assert.equal((await who.go("/auth/logout")).status, 404);
  assert.equal((await who.me()).user, "someone");
  assert.equal((await who.go("/auth/logout", { method: "POST", headers: { origin: SITE } })).status, 204);
  assert.deepEqual(await who.me(), { ready: true });
});
