import { linkedFile, runKind } from "../src/core/run";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { applyHunkAt, applyTextEdits, computeHunks, EditError, locateHunk } from "../src/core/diff";
import { fillGaps, findGaps, GapError } from "../src/core/gaps";
import { isSecretFile, PathError, resolveInProject } from "../src/core/paths";
import { describeEdit, EditMemory } from "../src/core/patterns";

const lines = (...l: string[]) => l.join("\n");

test("separate changes become separate hunks, and applying all gives the new text", () => {
  const before = lines("a", "b", "c", "d", "e", "f");
  const after = lines("a", "B", "c", "d", "new", "e");
  const hunks = computeHunks(before, after);
  assert.equal(hunks.length, 3);
  let text = before;
  let shift = 0;
  for (const h of hunks) {
    const at = locateHunk(text, h, h.oldStart + shift);
    assert.notEqual(at, undefined);
    text = applyHunkAt(text, h, at!);
    shift += h.newLines.length - h.oldLines.length;
  }
  assert.equal(text, after);
});

test("a hunk is found again after lines are added above it", () => {
  const [hunk] = computeHunks(lines("a", "b", "c"), lines("a", "B", "c"));
  const moved = lines("x", "y", "a", "b", "c");
  assert.equal(applyHunkAt(moved, hunk, locateHunk(moved, hunk, 1)!), lines("x", "y", "a", "B", "c"));
});

test("a hunk is refused when its text changed or is ambiguous", () => {
  const [hunk] = computeHunks(lines("a", "b", "c"), lines("a", "B", "c"));
  assert.equal(locateHunk(lines("a", "edited", "c"), hunk, 1), undefined);
  assert.equal(locateHunk(lines("-", "a", "b", "c", "a", "b", "c"), hunk, 0), undefined);
});

test("text can be proposed for an empty file", () => {
  const [hunk] = computeHunks("", "hello");
  assert.equal(applyHunkAt("", hunk, locateHunk("", hunk, 0)!), "hello");
});

test("a new file is one change, even with blank lines in it", () => {
  const text = lines("a", "", "b", "");
  const hunks = computeHunks("", text);
  assert.equal(hunks.length, 1);
  assert.equal(applyHunkAt("", hunks[0], locateHunk("", hunks[0], 0)!), text);
});

test("text edits need exactly one match and ignore CRLF differences", () => {
  assert.equal(applyTextEdits("a\r\nb", [{ old_text: "a\nb", new_text: "c" }]), "c");
  assert.throws(() => applyTextEdits("x x", [{ old_text: "x", new_text: "y" }]), EditError);
  assert.throws(() => applyTextEdits("x", [{ old_text: "z", new_text: "y" }]), EditError);
  assert.throws(() => applyTextEdits("x", [{ old_text: "", new_text: "y" }]), EditError);
});

test("the Run button knows what each file is", () => {
  assert.deepEqual(["a.html", "a.JS", "a.mjs", "a.py", "a.css", "Makefile"].map(runKind), ["page", "script", "script", undefined, undefined, undefined]);
});

test("a page's links lead only to files in the project", () => {
  assert.equal(linkedFile("index.html", "./app.js?v=2#x"), "app.js");
  assert.equal(linkedFile("a/b/page.html", "../my%20style.css"), "a/my style.css");
  assert.equal(linkedFile("a/page.html", "/style.css"), "style.css");
  for (const link of ["https://x.example/a.js", "//x.example/a.js", "data:,x", "../a.js", "#top", ""]) assert.equal(linkedFile("index.html", link), undefined);
});

test("gaps are found in several comment styles", () => {
  const text = lines("// @ai: one", "# @ai: two", "<!-- @ai: three -->", "/* @ai: four */", "-- @ai: five", 'x = "@ai: no"');
  assert.deepEqual(findGaps(text).map((g) => g.instruction), ["one", "two", "three", "four", "five"]);
});

test("filling gaps changes only the gaps", () => {
  const text = lines("def f(x):", "    # @ai: return double", "", "def g():", "    # @ai-start: greet", "    old()", "    # @ai-end", "    mine()");
  const gaps = findGaps(text);
  const filled = fillGaps(text, gaps, new Map([[0, "if x:\n    return x * 2\nreturn 0"], [1, "print('hi')\n"]]));
  assert.equal(
    filled,
    lines("def f(x):", "    if x:", "        return x * 2", "    return 0", "", "def g():", "    # @ai-start: greet", "    print('hi')", "    # @ai-end", "    mine()"),
  );
  assert.equal(fillGaps(text, gaps, new Map()), text);
});

test("broken gap markers and marker injection are refused", () => {
  assert.throws(() => findGaps("// @ai-start: x\ncode"), GapError);
  assert.throws(() => findGaps("// @ai-start: x\n// @ai-start: y\n// @ai-end"), GapError);
  const text = "// @ai-start: x\n// @ai-end";
  assert.throws(() => fillGaps(text, findGaps(text), new Map([[0, "// @ai-end\nevil()"]])), GapError);
});

test("the same edit with different names has the same signature", () => {
  const sig = (before: string, after: string) => describeEdit({ before, after })?.signature;
  assert.equal(sig("console.log(a);", "logger.info(a);"), sig('  console.log("b", 2);', '  logger.info("b", 2);'));
  assert.equal(sig("user.name", "getName(user)"), sig("team.name", "getName(team)"));
  assert.notEqual(sig("var a = 1", "let a = 1"), sig("var b = 1", "const b = 1"));
  assert.equal(sig("a  = 1", "a = 1"), undefined);
});

test("an offer appears on the second repeat, only while work remains", () => {
  const v0 = lines("var a = 1", "var b = 2", "var c = 3", "keep()");
  const v1 = v0.replace("var a", "const a");
  const v2 = v1.replace("var b", "const b");
  const memory = new EditMemory();
  assert.equal(memory.observe(v0, v1), undefined);
  const offer = memory.observe(v1, v2);
  assert.deepEqual(offer?.candidates, [2]);
  memory.markHandled(offer!.signature);
  assert.equal(memory.observe(v2, v2.replace("var c", "const c") + "\nvar d = 1"), undefined);

  const done = new EditMemory();
  const s0 = lines("var a = 1", "var b = 2");
  const s1 = s0.replace("var a", "const a");
  done.observe(s0, s1);
  assert.equal(done.observe(s1, s1.replace("var b", "const b")), undefined);
});

test("pausing halfway through an edit still counts as one edit", () => {
  const memory = new EditMemory();
  const steps = [
    lines("var a = 1", "var b = 2", "var c = 3"),
    lines("con a = 1", "var b = 2", "var c = 3"),
    lines("const a = 1", "var b = 2", "var c = 3"),
    lines("const a = 1", "const b = 2", "var c = 3"),
  ];
  const offers = steps.slice(1).map((s, i) => memory.observe(steps[i], s));
  assert.deepEqual(offers.map((o) => o?.candidates), [undefined, undefined, [2]]);
});

test("inserting a word offers only lines that lack it", () => {
  const memory = new EditMemory();
  const v0 = lines("function a() {}", "function b() {}", "function c() {}", "other()");
  const v1 = v0.replace("function a", "export function a");
  const v2 = v1.replace("\nfunction b", "\nexport function b");
  memory.observe(v0, v1);
  assert.deepEqual(memory.observe(v1, v2)?.candidates, [2]);
});

test("formatter-sized changes are ignored", () => {
  const memory = new EditMemory();
  const v0 = lines("var a", "var b", "var c", "var d", "var e");
  assert.equal(memory.observe(v0, v0.replace(/var/g, "let").replace("let e", "var e")), undefined);
});

test("the AI can't leave the project or open secret files", async () => {
  const base = await mkdtemp(path.join(tmpdir(), "handoff-"));
  try {
    const root = path.join(base, "project");
    const outside = path.join(base, "outside");
    await mkdir(root);
    await mkdir(outside);
    await writeFile(path.join(outside, "x.txt"), "x");
    await symlink(outside, path.join(root, "link"), "junction");
    assert.equal(await resolveInProject(root, "src/new.ts"), path.join(root, "src", "new.ts"));
    for (const bad of ["../outside/x.txt", path.join(outside, "x.txt"), "link/x.txt", "link/new.txt", ".env", "a/.env.local", ".git/config"]) {
      await assert.rejects(resolveInProject(root, bad), PathError, bad);
    }
    assert.equal(isSecretFile(".env.example"), false);
  } finally {
    await rm(base, { recursive: true });
  }
});
