import { Account, AccountProject, accounts } from "./accounts";
import { $, ask, el } from "./dom";
import type { FolderHost } from "./folder";

const MIN_PASSWORD = 8;
const LAST_PROJECT = "handoff:project";
const TIP_CLOSED = "handoff:tip-closed";
/** Set while someone is away at GitHub, so this page knows what they came back from. */
const AT_GITHUB = "handoff:at-github";
const NEW = "new";

let host: FolderHost;
let account: Account | undefined;
let started = false;

export function startAccounts(to: FolderHost) {
  host = to;
  if (!accounts) return;
  $("account").onclick = () => void openAccount();
  $("tip-log-in").onclick = () => void openAccount();
  $("tip-close").onclick = () => {
    localStorage.setItem(TIP_CLOSED, "1");
    render();
  };
  const fromGitHub = !!sessionStorage.getItem(AT_GITHUB);
  sessionStorage.removeItem(AT_GITHUB);
  accounts.start({
    changed(now) {
      const first = !started;
      started = true;
      account = now;
      render();
      if (first && now) void (fromGitHub ? openProjects() : reopen());
    },
    choosePassword: () => void choosePassword(),
    badLink: (message) => void (fromGitHub ? tell("GitHub login didn't work", `GitHub or Supabase said: ${message}`) : tell("That link didn't work", `${message}. Links work only once, and run out after a while. Ask for a new one.`)),
  });
}

function render() {
  const button = $("account");
  button.textContent = account?.email ?? "Log in";
  button.title = account ? `Logged in as ${account.email}` : "Log in or sign up";
  button.hidden = false;
  $("tip").hidden = !!account || !!localStorage.getItem(TIP_CLOSED);
}

const tell = (title: string, text: string) => ask(title, [el("p", {}, text)], "OK", async () => {});

/** Logs in if needed, then shows the account. */
export async function openAccount() {
  if (account) await showAccount(account);
  else if (await logIn()) await openProjects();
}

// ---- Logging in ----

type Screen = "logIn" | "signUp" | "reset";

/** Returns true once someone is logged in. */
async function logIn(): Promise<boolean> {
  let next: Screen | undefined = "logIn";
  let email = "";
  while (next) {
    const screen = next as Screen;
    next = undefined;
    const emailBox = el("input", { name: "email", type: "email", required: true, autocomplete: "username", value: email });
    const link = (text: string, to: Screen) => {
      const go = () => {
        next = to;
        email = emailBox.value; // Don't make them type it again.
        $<HTMLDialogElement>("dialog").close();
      };
      return el("button", { type: "button", class: "link", click: go }, text);
    };
    const body: Node[] = [...(screen === "reset" ? [] : [gitHubButton()]), el("label", {}, "Email", emailBox)];

    let message = "";
    if (screen === "logIn") {
      body.push(...passwordBox("current-password"), el("p", {}, link("Forgot your password?", "reset")), el("p", {}, "New here? ", link("Sign up", "signUp")));
      if (await ask("Log in", body, "Log in", (form) => accounts!.logIn(address(form), String(form.get("password"))))) return true;
    } else if (screen === "signUp") {
      body.push(...passwordBox("new-password"), el("p", {}, "Already have an account? ", link("Log in", "logIn")));
      const done = await ask("Sign up", body, "Sign up", async (form) => {
        if (await accounts!.signUp(address(form), newPassword(form))) return;
        message = `We sent a link to ${address(form)}. Click it to finish signing up. If nothing arrives, look in your spam folder. You may also already have an account, so try logging in.`;
      });
      if (done && !message) return true;
    } else {
      body.push(el("p", {}, link("Back to log in", "logIn")));
      await ask("Reset your password", body, "Send reset link", async (form) => {
        await accounts!.resetPassword(address(form));
        // The same answer either way, so nobody can find out who has an account.
        message = `If ${address(form)} has an account, a reset link is on its way.`;
      });
    }
    if (message) await tell("Check your email", message);
  }
  return false;
}

/** Stays hidden until Supabase says that GitHub logins are turned on. */
function gitHubButton() {
  const problem = el("p", { role: "alert", hidden: true });
  const button = el("button", { type: "button", class: "quiet" }, "Continue with GitHub");
  button.onclick = async () => {
    button.disabled = true;
    try {
      await host.save(); // The page is about to go away.
      sessionStorage.setItem(AT_GITHUB, "1");
      await accounts!.logInWithGitHub();
    } catch (error) {
      sessionStorage.removeItem(AT_GITHUB);
      problem.textContent = (error as Error).message;
      problem.hidden = false;
      button.disabled = false;
    }
  };
  const box = el("div", { class: "steps", hidden: true }, button, problem, el("p", {}, "Or use your email:"));
  void accounts!.hasGitHub().then((on) => (box.hidden = !on));
  return box;
}

const address = (form: FormData) => String(form.get("email")).trim();

function newPassword(form: FormData) {
  const password = String(form.get("password"));
  // The browser checks the length only when the password was typed by hand.
  if (password.length < MIN_PASSWORD) throw new Error(`Use at least ${MIN_PASSWORD} characters for your password.`);
  return password;
}

function passwordBox(kind: "current-password" | "new-password"): Node[] {
  const isNew = kind === "new-password";
  const input = el("input", { name: "password", type: "password", required: true, autocomplete: kind, ...(isNew ? { minlength: String(MIN_PASSWORD) } : {}) });
  const show = el("input", { type: "checkbox" });
  show.onchange = () => (input.type = show.checked ? "text" : "password");
  return [el("label", {}, isNew ? `Password (at least ${MIN_PASSWORD} characters)` : "Password", input), el("label", { class: "check" }, show, "Show password")];
}

async function choosePassword() {
  if (await ask("Choose a new password", passwordBox("new-password"), "Save password", (form) => accounts!.setPassword(newPassword(form)))) await tell("Password changed", "You're logged in. Use your new password from now on.");
}

async function showAccount({ email }: Account) {
  let projects = false;
  const see = () => {
    projects = true;
    $<HTMLDialogElement>("dialog").close();
  };
  await ask("Your account", [el("p", {}, `Logged in as ${email}.`), el("div", { class: "row" }, el("button", { type: "button", click: see }, "Your projects"))], "Log out", async () => {
    if (host.state.project) {
      await host.save();
      await host.opened(accounts!.closeProject());
    }
    localStorage.removeItem(LAST_PROJECT); // The next person here needn't know about it.
    await accounts!.logOut();
  });
  if (projects) await openProjects();
}

// ---- Projects ----

async function show(project: AccountProject) {
  await host.save();
  await host.opened(await accounts!.openProject(project));
  localStorage.setItem(LAST_PROJECT, project.id);
}

/** After a reload, goes back to the project that was open. */
async function reopen() {
  const id = localStorage.getItem(LAST_PROJECT);
  if (!id) return;
  try {
    const project = (await accounts!.projects()).find((p) => p.id === id);
    if (project) await show(project);
    else localStorage.removeItem(LAST_PROJECT);
  } catch (error) {
    await tell("Couldn't open your project", (error as Error).message);
  }
}

async function openProjects() {
  let projects: AccountProject[];
  let local: number;
  try {
    [projects, local] = await Promise.all([accounts!.projects(), accounts!.localFiles()]);
  } catch (error) {
    return void (await tell("Couldn't open your projects", (error as Error).message));
  }
  const select = el("select", { name: "project", "aria-label": "Project" }, ...projects.map((p) => el("option", { value: p.id }, p.name)), el("option", { value: NEW }, "New project…"));
  const name = el("input", { name: "name", required: true, maxlength: "100", autocomplete: "off" });
  const copy = el("label", { class: "check" }, el("input", { name: "copy", type: "checkbox" }), `Copy in the ${local === 1 ? "file" : `${local} files`} from this browser`);
  const making = el("div", { class: "steps" }, el("label", {}, "Name", name), ...(local ? [copy] : []));
  let doomed: AccountProject | undefined;
  const remove = el("button", { type: "button", class: "quiet" }, "Delete project…");
  remove.onclick = () => {
    doomed = projects.find((p) => p.id === select.value);
    $<HTMLDialogElement>("dialog").close();
  };
  const update = () => {
    const isNew = select.value === NEW;
    making.hidden = !isNew;
    name.disabled = !isNew; // A hidden box that must be filled in would block the form.
    remove.hidden = isNew;
  };
  select.onchange = update;
  update();
  await ask("Your projects", [el("p", {}, "Only you can open these. They're saved to your account, so you can use them on any computer."), select, making, el("div", {}, remove)], "Open", async (form) => {
    const chosen = projects.find((p) => p.id === select.value);
    if (chosen) return show(chosen);
    const wanted = String(form.get("name")).trim();
    if (!wanted) throw new Error("Give the project a name.");
    if (form.get("copy")) await host.save(); // So the copy has the latest typing.
    await show(await accounts!.createProject(wanted, !!form.get("copy")));
  });
  if (!doomed) return;
  const { id, name: title } = doomed;
  await ask("Delete project?", [el("p", {}, `${title} and all its files will be deleted for good. You can't undo this.`)], "Delete", async () => {
    await accounts!.deleteProject(id);
    if (host.state.project === id) await host.opened(accounts!.closeProject());
    if (localStorage.getItem(LAST_PROJECT) === id) localStorage.removeItem(LAST_PROJECT);
  });
  await openProjects();
}
