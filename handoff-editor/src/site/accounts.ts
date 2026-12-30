import { AuthClient, AuthError, Session as Login } from "@supabase/auth-js";
import type { Accounts } from "../web/accounts";
import { browserFiles, openPlace, useBrowserFiles } from "./api";
import { Database, ProjectFiles } from "./projects";
import supabase from "./supabase.json";

/** Takes the place of src/web/accounts.ts on the website. Supabase checks passwords and keeps the accounts. */

let auth: InstanceType<typeof AuthClient>;

/** The page that emailed links come back to. Supabase must list it under Redirect URLs. */
const here = () => `${location.origin}/`;

const SAY: Record<string, string> = {
  invalid_credentials: "That email or password isn't right.",
  email_not_confirmed: "Click the link in the email we sent you first, then log in.",
  over_email_send_rate_limit: "Too many emails have been sent. Wait an hour, then try again.",
  over_request_rate_limit: "Too many tries. Wait a few minutes, then try again.",
  email_address_not_authorized: "This site can't send email to that address yet. Its owner needs to set up an email service in Supabase.",
  same_password: "That's already your password. Choose a different one.",
};

/** Passes the answer on, or throws the problem in plain words. */
function checked<T extends { error: AuthError | null }>(answer: T): T {
  const { error } = answer;
  if (error) throw new Error(SAY[error.code ?? ""] ?? (error.name === "AuthRetryableFetchError" ? "Couldn't reach the login service. Check your internet connection." : error.message));
  return answer;
}

const login = async (): Promise<Login | null> => (await auth.getSession()).data.session;

/** The database, for whoever is logged in now. It stops working if someone else logs in. */
async function database(): Promise<Database> {
  const user = (await login())?.user.id;
  return new Database(async () => {
    const now = await login();
    return now && now.user.id === user ? now.access_token : undefined;
  });
}

export const accounts: Accounts = {
  start(on) {
    // Supabase puts the reason in the address when an emailed link or GitHub login fails.
    const problem = new URLSearchParams(location.hash.slice(1)).get("error_description") ?? new URLSearchParams(location.search).get("error_description");
    auth = new AuthClient({ url: `${supabase.url}/auth/v1`, headers: { apikey: supabase.publishableKey }, storageKey: "handoff:login" });
    auth.onAuthStateChange((event, session) => {
      // Supabase waits for this function, so anything that calls it back has to happen afterwards.
      setTimeout(() => {
        on.changed(session ? { email: session.user.email ?? "your account" } : undefined);
        if (event === "PASSWORD_RECOVERY") on.choosePassword();
        if (event === "INITIAL_SESSION" && problem) {
          history.replaceState(null, "", location.pathname);
          on.badLink(problem);
        }
      });
    });
  },
  signUp: async (email, password) => !!checked(await auth.signUp({ email, password, options: { emailRedirectTo: here() } })).data.session,
  logIn: async (email, password) => void checked(await auth.signInWithPassword({ email, password })),
  async hasGitHub() {
    const response = await fetch(`${supabase.url}/auth/v1/settings`, { headers: { apikey: supabase.publishableKey } }).catch(() => undefined);
    const settings = await response?.json().catch(() => undefined);
    return settings?.external?.github === true;
  },
  async logInWithGitHub() {
    // This asks GitHub only for the person's email and public profile, not for their repositories.
    const { data } = checked(await auth.signInWithOAuth({ provider: "github", options: { redirectTo: here(), skipBrowserRedirect: true } }));
    location.assign(data.url!);
  },
  logOut: async () => void checked(await auth.signOut({ scope: "local" })), // Other computers stay logged in.
  resetPassword: async (email) => void checked(await auth.resetPasswordForEmail(email, { redirectTo: here() })),
  setPassword: async (password) => void checked(await auth.updateUser({ password })),

  projects: async () => (await database()).projects(),
  localFiles: async () => (await browserFiles.files.list()).files.length,
  async createProject(name, copyLocalFiles) {
    const { files } = copyLocalFiles ? await browserFiles.files.list() : { files: [] };
    const copies = await Promise.all(files.map(async (path) => ({ path, content: (await browserFiles.files.read(path, true)) ?? "" })));
    return (await database()).create(name, copies);
  },
  deleteProject: async (id) => (await database()).delete(id),
  openProject: async ({ id, name }) => openPlace({ root: name, project: id, files: new ProjectFiles(await database(), id) }),
  closeProject: useBrowserFiles,
};
