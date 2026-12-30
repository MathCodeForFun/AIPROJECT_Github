import { decode, MAX_BYTES, tooBig } from "../core/files";
import type { AppState } from "../shared";
import { openAccount } from "../web/account";
import { $, el } from "../web/dom";
import type { FolderHost } from "../web/folder";
import { api, canPickFolder, pickFolder, useBrowserFiles } from "./api";

/** Takes the place of src/web/folder.ts on the website, where a page can't open a folder by its path. */
export async function openFolder(host: FolderHost) {
  const dialog = $<HTMLDialogElement>("dialog");
  const problem = el("p", { role: "alert", hidden: true });
  const run = (work: () => Promise<boolean>) => async () => {
    problem.hidden = true;
    try {
      if (await work()) dialog.close();
    } catch (error) {
      problem.textContent = (error as Error).message;
      problem.hidden = false;
    }
  };
  const change = (open: () => Promise<AppState | undefined> | AppState) =>
    run(async () => {
      await host.save();
      const next = await open();
      if (!next) return false;
      await host.opened(next);
      return true;
    });

  const upload = el("input", { type: "file", multiple: true, hidden: true });
  upload.onchange = run(async () => {
    const skipped: string[] = [];
    for (const file of upload.files ?? []) {
      try {
        if (file.size > MAX_BYTES) throw tooBig(file.name);
        const { text } = decode(new Uint8Array(await file.arrayBuffer()), file.name);
        await api("save", { path: file.name, text, base: null });
      } catch (error) {
        skipped.push((error as { status?: number }).status === 409 ? `${file.name} is already here, so it was left alone.` : (error as Error).message);
      }
    }
    upload.value = "";
    await host.filesAdded();
    if (skipped.length) throw new Error(skipped.join(" "));
    return true;
  });

  const open = host.current();
  const download = () => {
    const url = URL.createObjectURL(new Blob([open!.text], { type: "text/plain" }));
    el("a", { href: url, download: open!.path.split("/").at(-1)! }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };

  dialog.replaceChildren(
    el(
      "form",
      { submit: (event: Event) => event.preventDefault() },
      el("h2", {}, "Your files"),
      el("p", {}, "Projects in your account are private to you, and open on any computer."),
      el("div", { class: "row" }, el("button", { type: "button", click: () => (dialog.close(), setTimeout(openAccount)) }, "Your account")),
      ...(canPickFolder()
        ? [
            el("p", {}, "Work on a folder on your computer. Changes are saved straight into it."),
            el("div", { class: "row" }, el("button", { type: "button", click: change(pickFolder) }, "Open a folder")),
          ]
        : [el("p", {}, "To work on a folder on your computer, open this site in Chrome or Edge.")]),
      el("p", {}, "Or keep files in this browser. Clearing your browsing data deletes them, so download anything you want to keep."),
      el(
        "div",
        { class: "row" },
        el("button", { type: "button", class: "quiet", click: change(useBrowserFiles) }, "Use browser files"),
        el("button", { type: "button", class: "quiet", click: () => upload.click() }, "Add files"),
        ...(open ? [el("button", { type: "button", class: "quiet", click: download }, "Download open file")] : []),
      ),
      upload,
      problem,
      el("div", { class: "row" }, el("button", { type: "button", class: "quiet", click: () => dialog.close() }, "Close")),
    ),
  );
  dialog.showModal();
}
