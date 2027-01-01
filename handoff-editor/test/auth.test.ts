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
  tokenAnswer = { access_token: "the-token", scope: "" };
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    sent.push({ url, init });
    if (init.method === "DELETE") return new Response(null, { status: 204 });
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
    post(path: string, origin = SITE) {
      return this.go(path, { method: "POST", headers: { origin } });
    },
    async me() {
      return (await this.go("/auth/me")).json();
    },
    async start(path = "/auth/login") {
      const response = await this.go(path);
      assert.equal(response.status, 302);
      return new URL(response.headers.get("location")!);
    },
    /** Goes to GitHub and comes back. Returns where the site sends the visitor then. */
    async signIn(path?: string, result = "code=c") {
      const state = (await this.start(path)).searchParams.get("state");
      return (await this.go(`/auth/callback?${result}&state=${state}`)).headers.get("location");
    },
  };
}
const REPOS = "/auth/login?access=repos";
const NOBODY = { ready: true, repos: false };

test("Sign-in: goes to GitHub and back, and keeps only the username", async () => {
  const who = visitor();
  assert.deepEqual(await who.me(), NOBODY);
  const gitHub = await who.start();
  assert.equal(gitHub.origin + gitHub.pathname, "https://github.com/login/oauth/authorize");
  assert.equal(gitHub.searchParams.get("redirect_uri"), `${SITE}/auth/callback`);
  assert.equal(gitHub.searchParams.get("scope"), null);

  const back = await who.go(`/auth/callback?code=c&state=${gitHub.searchParams.get("state")}`);
  assert.equal(back.headers.get("location"), "/");
  const body = JSON.parse(String(sent[0].init.body));
  assert.equal(createHash("sha256").update(body.code_verifier).digest("base64url"), gitHub.searchParams.get("code_challenge"));
  assert.equal(body.client_secret, "the-secret");

  assert.deepEqual(await who.me(), { ready: true, user: "someone", repos: false });
  assert.equal(who.jar.size, 1);
  assert.equal((await who.post("/auth/token")).status, 401, "a plain sign-in keeps no token");
});

test("Sign-in: editing repositories needs GitHub's permission, and only this site gets the token", async () => {
  const who = visitor();
  assert.equal((await who.start(REPOS)).searchParams.get("scope"), "repo");
  const logged: string[] = [];
  console.error = (text: string) => void logged.push(text);
  assert.equal(await who.signIn(REPOS), "/?sign-in=failed", "GitHub didn't grant it");
  assert.equal(logged.length, 1);
  assert.deepEqual(await who.me(), NOBODY);

  tokenAnswer = { access_token: "the-token", scope: "repo" };
  assert.equal(await who.signIn(REPOS), "/?sign-in=repos");
  assert.deepEqual(await who.me(), { ready: true, user: "someone", repos: true });
  const kept = [...who.jar.values()][0];
  assert.ok(!kept.includes("the-token") && !Buffer.from(kept, "base64url").toString("latin1").includes("the-token"), "it is encrypted");
  assert.deepEqual(await (await who.post("/auth/token")).json(), { token: "the-token" });
  for (const origin of ["https://elsewhere.example", "null"]) assert.equal((await who.post("/auth/token", origin)).status, 403);
  assert.equal((await who.go("/auth/token", { method: "POST" })).status, 403);
  assert.equal((await who.go("/auth/token")).status, 404);
});

test("Sign-in: refuses one that this browser didn't start", async () => {
  const [who, other] = [visitor(), visitor()];
  const state = (await other.start()).searchParams.get("state");
  for (const query of [`code=c&state=${state}`, "code=c", "code=c&state="]) {
    assert.equal((await who.go(`/auth/callback?${query}`)).headers.get("location"), "/?sign-in=failed");
    await who.start();
  }
  assert.equal(sent.length, 0);
  assert.deepEqual(await who.me(), NOBODY);
});

test("Sign-in: a changed or expired session doesn't count", async () => {
  const who = visitor();
  await who.signIn();
  const [name, value] = [...who.jar][0];
  const bytes = Buffer.from(value, "base64url");
  const changed = [0, 12, 27, bytes.length - 1].map((i) => {
    const copy = Buffer.from(bytes);
    copy[i] ^= 1;
    return copy.toString("base64url");
  });
  for (const bad of [...changed, value.slice(0, 20), "x.y", ""]) {
    who.jar.set(name, bad);
    assert.deepEqual(await who.me(), NOBODY);
  }
  who.jar.set(name, value);
  assert.equal((await who.me()).user, "someone");
  process.env.GITHUB_CLIENT_SECRET = "a-new-secret";
  assert.deepEqual(await who.me(), NOBODY);
  process.env.GITHUB_CLIENT_SECRET = "the-secret";
  const later = realNow() + 31 * 24 * 60 * 60 * 1000;
  Date.now = () => later;
  assert.deepEqual(await who.me(), NOBODY);
});

test("Sign-in: explains cancelling, GitHub's errors and missing settings", async () => {
  const who = visitor();
  assert.equal(await who.signIn(undefined, "error=access_denied"), "/?sign-in=cancelled");
  const logged: string[] = [];
  console.error = (text: string) => void logged.push(text);
  tokenAnswer = { error: "incorrect_client_credentials" };
  assert.equal(await who.signIn(), "/?sign-in=failed");
  assert.deepEqual(logged, ["GitHub gave no token: incorrect_client_credentials"]);
  delete process.env.GITHUB_CLIENT_SECRET;
  assert.equal((await who.go("/auth/login")).headers.get("location"), "/?sign-in=setup");
  assert.deepEqual(await who.me(), { ready: false, repos: false });
});

test("Sign-in: only this site can sign someone out, which cancels the token on GitHub", async () => {
  const who = visitor();
  tokenAnswer = { access_token: "the-token", scope: "repo" };
  await who.signIn(REPOS);
  assert.equal((await who.post("/auth/logout", "https://elsewhere.example")).status, 403);
  assert.equal((await who.go("/auth/logout")).status, 404);
  assert.equal((await who.me()).user, "someone");
  assert.equal((await who.post("/auth/logout")).status, 204);
  assert.deepEqual(await who.me(), NOBODY);
  const { url, init } = sent.at(-1)!;
  assert.equal(`${init.method} ${url}`, "DELETE https://api.github.com/applications/the-id/token");
  assert.deepEqual(JSON.parse(String(init.body)), { access_token: "the-token" });
});
