import { Account, accounts } from "./accounts";
import { $, ask, el } from "./dom";

type Screen = "logIn" | "signUp" | "reset";

const MIN_PASSWORD = 8;
let account: Account | undefined;

/** Shows the account button. Visitors to a website never see a login that isn't real. */
export async function startAccounts() {
  if (!accounts.real && !["localhost", "127.0.0.1"].includes(location.hostname)) return;
  $("account").onclick = () => void (account ? showAccount(account) : openAccount());
  account = await accounts.current().catch(() => undefined);
  render();
}

function render() {
  const button = $("account");
  button.textContent = account?.email ?? "Log in";
  button.title = account ? `Logged in as ${account.email}` : "Log in or sign up";
  button.hidden = false;
}

async function openAccount() {
  let next: Screen | undefined = "logIn";
  let email = "";
  while (next) {
    const screen: Screen = next;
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
    const body: Node[] = accounts.real ? [] : [el("p", { class: "preview-note" }, "Preview only. Accounts aren't connected yet, so nothing is checked or saved. Don't use a real password.")];
    body.push(el("label", {}, "Email", emailBox));

    let message = "";
    if (screen === "logIn") {
      body.push(...passwordBox("current-password"), el("p", {}, link("Forgot your password?", "reset")), el("p", {}, "New here? ", link("Sign up", "signUp")));
      await ask("Log in", body, "Log in", async (form) => {
        account = await accounts.logIn(address(form), String(form.get("password")));
      });
    } else if (screen === "signUp") {
      body.push(...passwordBox("new-password"), el("p", {}, "Already have an account? ", link("Log in", "logIn")));
      await ask("Sign up", body, "Sign up", async (form) => {
        const password = String(form.get("password"));
        // The browser checks the length only when the password was typed by hand.
        if (password.length < MIN_PASSWORD) throw new Error(`Use at least ${MIN_PASSWORD} characters for your password.`);
        account = await accounts.signUp(address(form), password);
        if (!account) message = `We sent a link to ${address(form)}. Click it to finish signing up.`;
      });
    } else {
      body.push(el("p", {}, link("Back to log in", "logIn")));
      await ask("Reset your password", body, "Send reset link", async (form) => {
        await accounts.resetPassword(address(form));
        // The same answer either way, so nobody can find out who has an account.
        message = `If ${address(form)} has an account, a reset link is on its way.`;
      });
    }
    render();
    if (message) await ask("Check your email", [el("p", {}, message)], "OK", async () => {});
  }
}

const address = (form: FormData) => String(form.get("email")).trim();

function passwordBox(kind: "current-password" | "new-password"): Node[] {
  const isNew = kind === "new-password";
  const input = el("input", { name: "password", type: "password", required: true, autocomplete: kind, ...(isNew ? { minlength: String(MIN_PASSWORD) } : {}) });
  const show = el("input", { type: "checkbox" });
  show.onchange = () => (input.type = show.checked ? "text" : "password");
  return [el("label", {}, isNew ? `Password (at least ${MIN_PASSWORD} characters)` : "Password", input), el("label", { class: "check" }, show, "Show password")];
}

async function showAccount({ email }: Account) {
  await ask("Your account", [el("p", {}, `Logged in as ${email}.`)], "Log out", async () => {
    await accounts.logOut();
    account = undefined;
  });
  render();
}
