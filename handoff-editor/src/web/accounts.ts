import type { AppState } from "../shared";

/** What the login screens in account.ts need. The website's version is in src/site/accounts.ts. */

export interface Account {
  email: string;
}

export interface AccountProject {
  id: string;
  name: string;
}

export interface AccountEvents {
  /** Someone logged in or out, here or in another tab. Also called once at the start. */
  changed(account: Account | undefined): void;
  /** They came from a "reset password" email. */
  choosePassword(): void;
  /** They came from an email link, or from GitHub, and it didn't work. */
  badLink(message: string): void;
}

export interface Accounts {
  start(on: AccountEvents): void;
  /** Returns false if the person must first click a link in an email. */
  signUp(email: string, password: string): Promise<boolean>;
  /** Throws if the email or password is wrong. */
  logIn(email: string, password: string): Promise<void>;
  /** Whether people can log in with GitHub here. */
  hasGitHub(): Promise<boolean>;
  /** Leaves this page for GitHub, which sends the person back logged in. */
  logInWithGitHub(): Promise<void>;
  logOut(): Promise<void>;
  /** Emails a link for choosing a new password. */
  resetPassword(email: string): Promise<void>;
  setPassword(password: string): Promise<void>;

  projects(): Promise<AccountProject[]>;
  /** How many files this browser holds that could be copied into a project. */
  localFiles(): Promise<number>;
  createProject(name: string, copyLocalFiles: boolean): Promise<AccountProject>;
  deleteProject(id: string): Promise<void>;
  openProject(project: AccountProject): Promise<AppState>;
  /** Goes back to the files in this browser. */
  closeProject(): AppState;
}

/** On your own computer, files are already yours alone, so there are no accounts. */
export const accounts: Accounts | undefined = undefined as Accounts | undefined;
