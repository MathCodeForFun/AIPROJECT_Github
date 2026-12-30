/** How the Run button treats a file: a page is shown, and a script is run for its output. Undefined if it can't run here. */
export function runKind(file: string): "page" | "script" | undefined {
  if (/\.html?$/i.test(file)) return "page";
  if (/\.m?js$/i.test(file)) return "script";
  return undefined;
}

/** The project file that a page means by a link such as `../style.css`. Undefined for anything outside the project. */
export function linkedFile(page: string, link: string): string | undefined {
  if (/^([a-z][a-z\d+.-]*:|\/\/|#|\?|$)/i.test(link.trim())) return undefined;
  let path = link.trim().replace(/[?#].*$/, "");
  try {
    path = decodeURIComponent(path);
  } catch {
    // A stray % is part of the name.
  }
  const parts = path.startsWith("/") ? [] : page.split("/").slice(0, -1);
  for (const part of path.split("/")) {
    if (part === "..") {
      if (!parts.length) return undefined;
      parts.pop();
    } else if (part && part !== ".") parts.push(part);
  }
  return parts.join("/") || undefined;
}
