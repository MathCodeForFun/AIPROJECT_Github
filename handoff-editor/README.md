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

## Connect the chat

You can edit without an account. Choose the chat's model in **Settings**. All of them need an API key from one of these services, except the built-in Code Builder.

| Service | Cost | Good to know |
|---|---|---|
| [OpenRouter](https://openrouter.ai/settings/keys) (default) | Free models | You must be 18 or older. There is a daily limit, 50 requests for a new account, and one message can use several. |
| [Claude](https://platform.claude.com) | Billed to your account | More capable. |

Send a message and click **Connect**, or use the key button in **Settings**. The key is kept in memory and forgotten when Handoff stops.

To stay connected on your own computer, set `OPENROUTER_API_KEY` before you start Handoff. For Claude, set `ANTHROPIC_API_KEY` or run `ant auth login` with the [ant CLI](https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart).

### Use the Code Builder without a key

The Code Builder is a small machine learning model that comes with Handoff. It learned from example requests to recognize what you're asking for, and it answers with ready-made code. It doesn't write new code of its own the way the large models do. It works inside Handoff, so your messages and files aren't sent to an AI service.

It can build common page parts (menus, forms, to-do lists, quizzes and more), write simple styles, write small JavaScript and Python functions, and explain basic ideas. For example:

- "Make a page about space with a navbar with Home, Planets and Stars, a quiz and a footer"
- "Make the heading blue and centered"
- "Write a function that reverses text"

It writes only HTML, CSS, JavaScript and Python. It can't fix bugs or write something it has no code for. Send "help" to see what it knows.

To teach it new wording, add examples to `src/core/builder/examples.ts` and run `npm run train`. New things to build also need code in `page.ts` or `functions.ts`, next to it.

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

`dist-site/_headers` holds the site's security rules in Netlify's format. Another host may need them set up differently.

### Edit GitHub repositories

On the website, click **Repositories**, allow access on GitHub, and pick one.

- Your changes stay drafts in the browser until you click **Commit**. All of them go into one commit.
- To leave the current branch as it is, type a new branch name when you commit.
- If someone else changed the same file, Handoff refuses to overwrite it and asks for a new branch.
- The chat can read and edit the open repository like any other project, so the AI service sees the files it reads.
- An organization may have to approve the OAuth app before its repositories can be opened.

### Set up GitHub sign-in

Signing in is optional. **Sign in** only reads the visitor's GitHub username. **Repositories** asks for more: GitHub's `repo` permission, which covers every repository they can use, because OAuth apps can't ask for just one. That access is kept in an encrypted cookie for up to 30 days, and signing out cancels it on GitHub.

This needs Netlify to build the site from your repository, because it runs the code in `netlify/functions`. Uploading `dist-site` by hand leaves that out. To set it up once:

1. On GitHub, open **Settings > Developer settings > OAuth apps** and click **New OAuth app**.
2. Enter your site's address as the homepage, and the same address followed by `/auth/callback` as the callback URL, such as `https://your-site.netlify.app/auth/callback`.
3. Register the app, then click **Generate a new client secret**.
4. In Netlify, open your project's environment variables and add `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`. Never put the secret in the code.
5. Deploy the site again, so it picks them up.

A sign-in lasts 30 days. Replacing the client secret signs everyone out. If a sign-in fails, the reason is in Netlify's log for the `auth` function.

## Work on Handoff itself

```
npm run typecheck
npm test
```

- `src/core`: finding changes, gaps and repeated edits, and path checks
- `src/core/builder`: the Code Builder's model, its training examples and its ready-made code
- `src/server`: files, the chatbot and its tools, and the local web server
- `src/web`: the page
- `src/site`: what the website uses in place of the local server
- `netlify/functions`: GitHub sign-in for the website, which `src/site/github.ts` uses
