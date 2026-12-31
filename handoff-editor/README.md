# Handoff

A code editor with an AI chat beside your code. Write by hand, and hand over the parts you want help with.

It runs on your own computer and opens in your browser.

## Start it

You need [Node.js](https://nodejs.org) 20 or newer.

```
npm install
npm start -- "C:\path\to\your\project"
```

Then open http://127.0.0.1:4317. You can switch folders later by clicking the folder name. Files save as you type.

To rename or delete a file, right-click it in the list or use the **⋯** button beside it. Deleting is permanent, so the file doesn't go to the Recycle Bin.

**Run** shows an HTML page, or the output of a JavaScript file, below your code. The code is sealed off from the editor. It can't load the project's images, and scripts can't import other project files.

## Edit a GitHub repository

Click **GitHub**, sign in with the code it shows you, and pick a repository. This needs a one-time setup, described below.

- Your changes stay drafts until you click **Commit**. All of them go into one commit.
- **Auto-commit**, below the file list, copies your drafts to a branch called `handoff-drafts` about 2 minutes after your last change. It's off until you turn it on for a repository, and leaves out files that usually hold secrets. Your changes stay drafts, so click **Commit** when they're ready for your own branch.
- To leave the current branch as it is, type a new branch name when you commit.
- If someone else changed the same file, Handoff refuses to overwrite it and asks for a new branch.
- Drafts are kept in the browser on the website, or in the `.handoff` folder in your home folder on your own computer. The sign-in itself is only kept in memory.
- Commands can't run on a GitHub repository, because its files aren't on your computer.

### Set up GitHub sign-in

The owner of the site does this once:

1. On GitHub, open **Settings > Developer settings > OAuth apps** and click **New OAuth app**.
2. Enter a name and your site's address. For the callback URL, use the Supabase one described under [Accounts](#accounts) if people log in with GitHub, or the site's address if not.
3. Tick **Enable Device Flow** and register the app.
4. Copy the **Client ID** into `GITHUB_CLIENT_ID` in `src/shared.ts`. It isn't a secret. Never put a client secret in the code.

## Connect the chat

You can edit without an account. The chat needs an API key from one of these services. Choose the model in **Settings**.

| Service | Cost | Good to know |
|---|---|---|
| [OpenRouter](https://openrouter.ai/settings/keys) (default) | Free models | You must be 18 or older. There is a daily limit, 50 requests for a new account, and one message can use several. |
| [Claude](https://platform.claude.com) | Billed to your account | More capable. |

Send a message and click **Connect**, or use the key button in **Settings**. The key is kept in memory and forgotten when Handoff stops.

To stay connected on your own computer, set `OPENROUTER_API_KEY` before you start Handoff. For Claude, set `ANTHROPIC_API_KEY` or run `ant auth login` with the [ant CLI](https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart).

## Choose how much the AI does

| Mode | What happens |
|---|---|
| **Manual** | The AI is off. You write everything. |
| **Assist** | The chat suggests changes, and you accept or reject each one. Your files stay as they are until you accept. |
| **Auto** | The chat edits files itself and works until the task is done. It asks before running a command. |

Switching to Manual stops whatever the AI is doing. After an Auto task, **Undo these changes** puts the files back, apart from any that changed since. It can't undo what a command did.

## Share the work inside a file

**Leave a gap.** Write a comment in your language's own style and click **Fill this gap**:

```js
// @ai: sort users by last login, newest first
```

```python
# @ai-start: check that the email address is valid
# @ai-end
```

The first form is replaced by code. The second keeps its markers, so you can fill it again. Filling a gap can't change any other line.

**Start a repetitive edit.** Make the same kind of edit on two lines, and the chat offers to finish the similar ones. Spotting the repeat happens on your computer, and nothing is sent unless you accept the offer.

**Point at code.** Select some lines before you send a message, and the chat sees which ones you mean.

## What gets sent to the AI service

- The chat sends your messages, your selection, the files it reads and the output of commands you approve.
- Filling gaps and finishing an edit send the whole current file.
- Files that usually hold secrets, such as `.env` and private keys, are never opened for the AI. A command you approve could still print one.
- Some free models may store what you send or use it for training. You can limit this in your OpenRouter privacy settings.
- Claude Opus 5.6 needs an account with 30-day data retention.
- If a Claude model's safety checks decline a request, another Claude model may answer it.

## Limits

- Commands run with your permissions and aren't sandboxed, so read them before you approve. Your AI keys aren't passed to them.
- Chats aren't saved. Reloading the page clears what you see, and stopping Handoff ends the conversation.
- It opens UTF-8 text files up to 2 MB.

## Put it on a website

```
npm run site
```

This makes `dist-site`, a version that runs entirely in the page. Upload that folder, or a zip of what's in it, to a static host such as Netlify. Compared with the version on your computer:

- Files are kept in the visitor's browser. In Chrome and Edge, visitors can open a real folder instead.
- The AI can't run commands.
- Each visitor pastes their own API key, which goes only to the service it belongs to. Never put a key in the site's files, because anyone could read it.

### Accounts

Visitors can use the site without an account. If they sign up, they can keep projects in it that only they can open, on any computer. [Supabase](https://supabase.com) checks passwords and stores the projects. Accounts exist only on the website, not in the version on your computer.

To set it up:

1. Create a Supabase project, and put its URL and **publishable** key in `src/site/supabase.json`. Both are meant to be public. Never use a secret or `service_role` key.
2. Paste `supabase/schema.sql` into Supabase's **SQL Editor** and run it. It holds the rules that keep projects private.
3. In **Authentication > URL Configuration**, set **Site URL** to your site's address, and add any other address you use to **Redirect URLs**, such as `http://localhost:62190/**`.
4. Before other people sign up, set up your own email service under **Authentication > SMTP**. Supabase's built-in one only sends to members of your Supabase organization, and only 2 emails an hour.

To let people log in with GitHub, create a GitHub OAuth app whose callback URL is `https://YOUR-PROJECT.supabase.co/auth/v1/callback`. Then turn on GitHub in Supabase under **Authentication > Sign In / Providers**, and paste in the app's client ID and client secret there. The secret belongs only in Supabase, never in this code. The button appears by itself once this is done. The same OAuth app can also be used for [editing repositories](#set-up-github-sign-in). Logging in doesn't give Handoff access to anyone's repositories.

`dist-site/_headers` holds the site's security rules, and `dist-site/_redirects` passes GitHub sign-in requests on to GitHub. Both are in Netlify's format, and another host may need them set up differently.

## Work on Handoff itself

```
npm run typecheck
npm test
```

- `src/core`: finding changes, gaps and repeated edits, and path checks
- `src/server`: files, the chatbot and its tools, and the local web server
- `src/web`: the page
- `src/site`: what the website uses in place of the local server
