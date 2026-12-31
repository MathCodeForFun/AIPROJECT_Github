import { isSecretFile } from "../core/secrets";
import { BACKUP_BRANCH } from "../shared";
import type { AppState, GitHubBackup, GitHubChange, GitHubCode, GitHubRepo } from "../shared";
import { api } from "./api";
import { $, ask, el } from "./dom";
import type { FolderHost } from "./folder";

export interface GitHubHost extends FolderHost {
  /** Shows a new state without closing the open files. */
  update(state: AppState): Promise<void>;
  say(...content: (Node | string)[]): void;
}

const SIGN_IN_PAGE = "https://github.com/login/device";
const link = (href: string, text: string) => el("a", { href, target: "_blank", rel: "noopener noreferrer" }, text);

export async function openGitHub(host: GitHubHost) {
  if (host.state.github.user) await chooseRepo(host);
  else await signIn(host);
}

async function signIn(host: GitHubHost) {
  const dialog = $<HTMLDialogElement>("dialog");
  const problem = el("p", { role: "alert", hidden: true });
  const steps = el("div", { class: "steps" }, el("p", {}, "Getting a code from GitHub…"));
  dialog.replaceChildren(
    el(
      "form",
      { submit: (event: Event) => event.preventDefault() },
      el("h2", {}, "Sign in to GitHub"),
      steps,
      problem,
      el("div", { class: "row" }, el("button", { type: "button", class: "quiet", click: () => dialog.close() }, "Cancel")),
    ),
  );
  dialog.showModal();
  const open = () => dialog.open && steps.isConnected;
  try {
    const { code, interval } = await api<GitHubCode>("githubSignIn");
    if (!open()) return;
    const copy = el("button", { type: "button", class: "quiet" }, "Copy");
    copy.onclick = () => void navigator.clipboard.writeText(code).then(() => (copy.textContent = "Copied"), () => (copy.textContent = "Select it to copy"));
    steps.replaceChildren(
      el("p", {}, "1. Copy this code:"),
      el("div", { class: "row" }, el("code", { class: "device-code" }, code), copy),
      el("p", {}, "2. ", link(SIGN_IN_PAGE, "Open GitHub"), " and paste it there."),
      el("p", {}, "GitHub will ask to let Handoff read and change your repositories, including private ones. You'll need to sign in again if you reload this page or restart Handoff."),
      el("p", { role: "status" }, "Waiting for GitHub…"),
    );
    for (let wait: number | undefined = interval; wait; ) {
      await new Promise((resolve) => setTimeout(resolve, wait! * 1000));
      if (!open()) return;
      const answer: { wait?: number; state: AppState } = await api("githubCheck");
      wait = answer.wait;
      if (!wait) await host.update(answer.state);
    }
  } catch (error) {
    if (!open()) return;
    steps.replaceChildren();
    problem.textContent = (error as Error).message;
    problem.hidden = false;
    return;
  }
  if (!open()) return;
  dialog.close();
  await chooseRepo(host);
}

async function chooseRepo(host: GitHubHost) {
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
  const signOut = async () => {
    await host.update(await api<AppState>("githubSignOut"));
    $<HTMLDialogElement>("dialog").close();
  };
  const done = ask(
    "Open a GitHub repository",
    [
      el("div", { class: "row" }, el("span", {}, `Signed in as ${host.state.github.user}`), el("button", { type: "button", class: "quiet", click: () => void signOut() }, "Sign out")),
      filter,
      select,
      status,
      el("label", {}, "Branch (leave empty for the main one)", el("input", { name: "branch", spellcheck: "false", autocomplete: "off" })),
      el("p", {}, "Your changes stay drafts until you click Commit."),
    ],
    "Open",
    async (form) => {
      await host.save();
      await host.opened(await api<AppState>("githubOpen", { repo: form.get("repo"), branch: form.get("branch") }));
    },
  );
  try {
    repos = await api<GitHubRepo[]>("githubRepos");
    show();
  } catch (error) {
    status.textContent = (error as Error).message;
  }
  await done;
}

// ---- Auto-commit ----

const LOOK_EVERY_MS = 30_000;
const AFTER_PROBLEM_MS = 5 * 60_000;
/** Kept for each repository, so turning it on for one never affects another. */
const switchKey = (repo: string) => `handoff:auto-commit:${repo}`;
/** Only what the user confirmed counts, not how the switch looks while they're still being asked. */
const isOn = (repo: string | undefined) => !!repo && localStorage.getItem(switchKey(repo)) === "1";
let shownFor: string | undefined;
let backingUp = false;
let notBefore = 0;

export function startAutoCommit(host: GitHubHost) {
  const box = $<HTMLInputElement>("auto-commit");
  box.onchange = () => void toggle(host, box.checked);
  setInterval(() => isOn(host.state.github.repo) && Date.now() >= notBefore && void backUp(host, false), LOOK_EVERY_MS);
}

/** Shows the switch for the open repository, if there is one. */
export function renderAutoCommit({ github: { repo } }: AppState) {
  if (repo === shownFor) return;
  shownFor = repo;
  notBefore = 0;
  $("auto").hidden = !repo;
  const on = isOn(repo);
  $<HTMLInputElement>("auto-commit").checked = on;
  status(on ? `On. Goes to ${BACKUP_BRANCH}.` : "Off");
}

function status(text: string | Node[], bad = false) {
  $("auto-status").replaceChildren(...[text].flat());
  $("auto-status").classList.toggle("bad", bad);
}

async function toggle(host: GitHubHost, on: boolean) {
  const { repo } = host.state.github;
  if (!repo) return;
  if (!on) {
    localStorage.removeItem(switchKey(repo));
    return status("Off");
  }
  const agreed = await ask(
    "Turn on auto-commit?",
    [
      el("p", {}, `About 2 minutes after your last change, Handoff will copy your drafts to a branch called ${BACKUP_BRANCH} in ${repo}. Your other branches change only when you click Commit.`),
      el("p", {}, "If the repository is public, anyone can see that branch, including unfinished work. Files that usually hold secrets, such as .env, are left out."),
      el("p", {}, "It works only while this page is open and you're signed in to GitHub."),
    ],
    "Turn on",
    async () => localStorage.setItem(switchKey(repo), "1"),
  );
  if (!agreed) return void ($<HTMLInputElement>("auto-commit").checked = false);
  status(`On. Goes to ${BACKUP_BRANCH}.`);
  await host.save().catch(() => undefined); // The editor reports files it can't save.
  await backUp(host, true);
}

async function backUp(host: GitHubHost, now: boolean) {
  const { repo } = host.state.github;
  if (!repo || backingUp) return;
  backingUp = true;
  try {
    const { url, leftOut } = await api<GitHubBackup>("githubBackUp", { now });
    if (host.state.github.repo !== repo || !isOn(repo)) return;
    const without = leftOut.length ? ` Left out ${leftOut.join(", ")}, which may hold secrets.` : "";
    const time = new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    if (url) status([link(url, `Committed at ${time}`), document.createTextNode(`.${without}`)]);
    else if (without) status(`On.${without}`);
  } catch (error) {
    notBefore = Date.now() + AFTER_PROBLEM_MS;
    if (host.state.github.repo === repo && isOn(repo)) status(`Not committed. ${(error as Error).message}`, true);
  } finally {
    backingUp = false;
  }
}

// ---- Commit ----

export async function openCommit(host: GitHubHost) {
  await host.save();
  const changes = await api<GitHubChange[]>("githubChanges");
  const { repo, branch } = host.state.github;
  if (!changes.length) return host.say(`Nothing to commit. ${repo} has no changes from you.`);
  let discard = false;
  const throwAway = () => {
    discard = true;
    $<HTMLDialogElement>("dialog").close();
  };
  let url = "";
  const done = await ask(
    `Commit to ${repo}`,
    [
      el("ul", { class: "changes" }, ...changes.map(({ path, what }) => el("li", {}, `${path} (${what})`, ...(what !== "deleted" && isSecretFile(path) ? [el("b", {}, " This may hold secrets!")] : [])))),
      el("label", {}, "What did you change?", el("input", { name: "message", required: true, autocomplete: "off" })),
      el("label", {}, "Branch", el("input", { name: "branch", required: true, value: branch!, spellcheck: "false", autocomplete: "off" })),
      el("p", {}, "To leave this branch as it is, type a new branch name."),
      el("div", { class: "row" }, el("button", { type: "button", class: "quiet", click: throwAway }, "Discard changes…")),
    ],
    "Commit",
    async (form) => {
      const result = await api<{ url: string; state: AppState }>("githubCommit", { message: form.get("message"), branch: form.get("branch") });
      url = result.url;
      await host.update(result.state);
    },
  );
  if (done) return host.say(`Committed to ${host.state.github.branch}. `, link(url, "See it on GitHub"));
  if (!discard) return;
  await ask("Discard changes?", [el("p", {}, `Your ${changes.length === 1 ? "change" : `${changes.length} changes`} since the last commit will be lost, and the newest version from GitHub will open. You can't undo this.`)], "Discard", async () => {
    await host.update(await api<AppState>("githubDiscard"));
  });
}
