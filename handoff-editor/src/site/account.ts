import { $, ask, el } from "../web/dom";

/** The sign-in button, which only the website has. netlify/functions/auth.ts does the work. */

const NOT_SET_UP = "GitHub sign-in isn't set up on this site yet. The README explains how.";
const PROBLEMS: Record<string, string> = {
  setup: NOT_SET_UP,
  cancelled: "You cancelled the sign-in on GitHub.",
  failed: "The sign-in didn't work. Please try again.",
};

let account: { ready: boolean; user?: string } = { ready: false };
const button = $("account");

async function load() {
  try {
    const response = await fetch("/auth/me");
    if (response.ok) account = await response.json();
  } catch {
    // Somewhere that can't run the sign-in code, such as a plain file server.
  }
  button.textContent = account.user ?? "Sign in";
  button.title = account.user ? `Signed in as ${account.user}` : "Sign in with GitHub";
  button.hidden = false;
}

const signIn = (problem?: string) =>
  ask(
    "Sign in with GitHub",
    [
      ...(problem ? [el("p", { role: "alert" }, problem)] : []),
      el("p", {}, "Handoff only reads your GitHub username. It can't see or change your repositories."),
      el("p", {}, "You'll leave this page for a moment, which clears your chat and API key. Files in this browser are kept."),
    ],
    "Continue to GitHub",
    async () => {
      if (!account.ready) throw new Error(NOT_SET_UP);
      location.assign("/auth/login");
    },
  );

const signOut = () =>
  ask("Your account", [el("p", {}, `You're signed in with GitHub as ${account.user}.`)], "Sign out", async () => {
    const response = await fetch("/auth/logout", { method: "POST" });
    if (!response.ok) throw new Error("Couldn't sign you out. Please try again.");
    account = { ready: true };
    await load();
  });

button.onclick = () => void (account.user ? signOut() : signIn());

void load().then(() => {
  const problem = new URLSearchParams(location.search).get("sign-in");
  if (!problem) return;
  history.replaceState(null, "", "/");
  void signIn(PROBLEMS[problem] ?? PROBLEMS.failed);
});
