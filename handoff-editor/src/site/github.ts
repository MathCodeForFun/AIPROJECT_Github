import { isSecretFile } from "../core/secrets";
import { $, ask, el } from "../web/dom";
import type { GitHubHost } from "../web/github";
import { changeRepository, currentRepository, gitHub, openRepository, useBrowserFiles } from "./api";
import type { GitHubRepo } from "./repository";

/** Takes the place of src/web/github.ts on the website. netlify/functions/auth.ts does the signing in. */

const NOT_SET_UP = "GitHub sign-in isn't set up on this site yet. The README explains how.";
const PROBLEMS: Record<string, string> = {
  setup: NOT_SET_UP,
  cancelled: "You cancelled the sign-in on GitHub.",
  failed: "The sign-in didn't work. Please try again.",
};

let host: GitHubHost;
let account: { ready: boolean; user?: string; repos?: boolean } = { ready: false };

export const savedLabel = () => (currentRepository() ? "Draft saved" : "Saved");

export function renderGitHub() {
  const open = currentRepository();
  $("commit").hidden = !open;
  if (open) $("commit").title = `Save your changes to ${open.repo} on GitHub, branch ${open.branch}`;
}

export function startGitHub(theHost: GitHubHost) {
  host = theHost;
  $("account").onclick = () => void (account.user ? showAccount() : signIn());
  $("repos").onclick = () => void openRepositories();
  $("commit").onclick = () => void host.guard(commit);
  void loadAccount().then(() => {
    const result = new URLSearchParams(location.search).get("sign-in");
    if (!result) return;
    history.replaceState(null, "", "/");
    if (result === "repos") void openRepositories();
    else void signIn(PROBLEMS[result] ?? PROBLEMS.failed);
  });
}

// ---- Signing in ----

async function loadAccount() {
  try {
    const response = await fetch("/auth/me");
    if (response.ok) account = await response.json();
  } catch {
    // Somewhere that can't run the sign-in code, such as a plain file server.
  }
  const button = $("account");
  button.textContent = account.user ?? "Sign in";
  button.title = account.user ? `Signed in as ${account.user}` : "Sign in with GitHub";
  button.hidden = false;
}

async function goToGitHub(path: string) {
  if (!account.ready) throw new Error(NOT_SET_UP);
  await host.save();
  location.assign(path);
}

const alert = (problem?: string) => (problem ? [el("p", { role: "alert" }, problem)] : []);
const leaving = () => el("p", {}, "You'll leave this page for a moment, which clears your chat and API key. Files in this browser and drafts are kept.");

const signIn = (problem?: string) =>
  ask(
    "Sign in with GitHub",
    [...alert(problem), el("p", {}, "This only reads your GitHub username. Handoff asks separately before it can use your repositories."), leaving()],
    "Continue to GitHub",
    () => goToGitHub("/auth/login"),
  );

const allowRepositories = (problem?: string) =>
  ask(
    "Edit your GitHub repositories",
    [
      ...alert(problem),
      el("p", {}, "GitHub will ask to let Handoff read and change all your repositories, including private ones. Nothing changes there until you click Commit."),
      leaving(),
    ],
    "Continue to GitHub",
    () => goToGitHub("/auth/login?access=repos"),
  );

const showAccount = () =>
  ask(
    "Your account",
    [
      el("p", {}, `You're signed in with GitHub as ${account.user}.`),
      ...(account.repos ? [el("p", {}, "Signing out ends Handoff's access to your repositories. Changes you haven't committed stay in this browser, where anyone who uses it could find them.")] : []),
    ],
    "Sign out",
    async () => {
      if (currentRepository()) {
        await host.save();
        await host.opened(useBrowserFiles());
      }
      const response = await fetch("/auth/logout", { method: "POST" });
      if (!response.ok) throw new Error("Couldn't sign you out. Please try again.");
      gitHub.forget();
      account = { ready: true };
      await loadAccount();
    },
  );

// ---- Repositories ----

export async function openRepositories(): Promise<void> {
  if (!account.repos) return void (await allowRepositories());
  const dialog = $<HTMLDialogElement>("dialog");
  const select = el("select", { name: "repo", size: "8", required: true, "aria-label": "Repository" });
  const filter = el("input", { type: "search", placeholder: "Find a repository", "aria-label": "Find a repository" });
  const status = el("p", { role: "status" }, "Loading your repositories…");
  let repos: GitHubRepo[] = [];
  const show = () => {
    const query = filter.value.trim().toLowerCase();
    const found = repos.filter((r) => r.name.toLowerCase().includes(query));
    select.replaceChildren(...found.map((r) => el("option", { value: r.name }, r.private ? `${r.name} (private)` : r.name)));
    if (found.length) select.selectedIndex = 0;
    status.textContent = found.length ? "" : "No repositories found.";
  };
  filter.oninput = show;
  const done = ask(
    "Open a GitHub repository",
    [filter, select, status, el("label", {}, "Branch (leave empty for the main one)", el("input", { name: "branch", spellcheck: "false", autocomplete: "off" })), el("p", {}, "Your changes stay drafts until you click Commit.")],
    "Open",
    async (form) => {
      await host.save();
      await host.opened(await openRepository(String(form.get("repo")), String(form.get("branch")).trim()));
    },
  );
  try {
    repos = await gitHub.repos();
    show();
  } catch (error) {
    status.textContent = (error as Error).message;
    if (gitHub.needsAccess && select.isConnected && dialog.open) {
      dialog.close();
      return void (await allowRepositories("Your GitHub access has ended. Allow it again to carry on."));
    }
  }
  await done;
}

// ---- Commit ----

async function commit() {
  await host.save();
  const open = currentRepository()!;
  const changes = open.changed();
  if (!changes.length) return host.say(`Nothing to commit. ${open.repo} has no changes from you.`);
  let discard = false;
  const throwAway = () => {
    discard = true;
    $<HTMLDialogElement>("dialog").close();
  };
  let url = "";
  const done = await ask(
    `Commit to ${open.repo}`,
    [
      el("ul", { class: "changes" }, ...changes.map(({ path, what }) => el("li", {}, `${path} (${what})`, ...(what !== "deleted" && isSecretFile(path) ? [el("b", {}, " This may hold secrets!")] : [])))),
      el("label", {}, "What did you change?", el("input", { name: "message", required: true, autocomplete: "off" })),
      el("label", {}, "Branch", el("input", { name: "branch", required: true, value: open.branch, spellcheck: "false", autocomplete: "off" })),
      el("p", {}, "To leave this branch as it is, type a new branch name."),
      el("div", { class: "row" }, el("button", { type: "button", class: "quiet", click: throwAway }, "Discard changes…")),
    ],
    "Commit",
    async (form) => {
      const [message, branch] = [String(form.get("message")).trim(), String(form.get("branch")).trim()];
      if (!message || !branch) throw new Error("Fill in both boxes.");
      ({ url } = await changeRepository((files) => files.commit(message, branch)));
      await host.update(host.state);
    },
  );
  if (done) return host.say(`Committed to ${open.branch}. `, el("a", { href: url, target: "_blank", rel: "noopener noreferrer" }, "See it on GitHub"));
  if (!discard) return;
  await ask("Discard changes?", [el("p", {}, `Your ${changes.length === 1 ? "change" : `${changes.length} changes`} since the last commit will be lost, and the newest version from GitHub will open. You can't undo this.`)], "Discard", async () => {
    await changeRepository((files) => files.discard());
    await host.update(host.state);
  });
}
