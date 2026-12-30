/** Who can log in. The screens in account.ts use only this, so Supabase can take over here without changing them. */

export interface Account {
  email: string;
}

export interface Accounts {
  /** False while this is only a stand-in that checks nothing. */
  readonly real: boolean;
  /** Whoever is still logged in from last time. */
  current(): Promise<Account | undefined>;
  /** Resolves to undefined if the person must first click a link in an email. */
  signUp(email: string, password: string): Promise<Account | undefined>;
  /** Throws if the email or password is wrong. */
  logIn(email: string, password: string): Promise<Account>;
  logOut(): Promise<void>;
  /** Emails a link for choosing a new password. */
  resetPassword(email: string): Promise<void>;
}

/** Lets the screens be tried. It protects nothing: any password works, and passwords are never kept or sent. */
const standIn: Accounts = {
  real: false,
  current: async () => undefined,
  signUp: async (email) => ({ email }),
  logIn: async (email) => ({ email }),
  logOut: async () => {},
  resetPassword: async () => {
    throw new Error("Accounts aren't connected yet, so no email can be sent.");
  },
};

export const accounts: Accounts = standIn;
