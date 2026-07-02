import { expect, test, beforeAll } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { dispatch } from "../src/tool";
import { toolCallFromWire } from "../src/chat";
import {
  all,
  invokeTool,
  maxSearchMatches,
  maxSliceLines,
  readFile,
  readFileSlice,
  resolve,
  searchText,
  writeFile,
} from "../src/repo-tools";

function lines(s: string): number {
  return s.split("\n").length;
}

function repeat(n: number, f: (i: number) => string): string {
  return Array.from({ length: n }, (_, i) => f(i)).join("");
}

let root = "";

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "selftest_"));
  fs.writeFileSync(
    path.join(root, "big.ml"),
    repeat(300, (i) => `line ${i + 1}\n`),
  );
  fs.writeFileSync(
    path.join(root, "a.ml"),
    repeat(35, (i) => `NEEDLE ${i + 1}\n`),
  );
  fs.writeFileSync(
    path.join(root, "b.ml"),
    repeat(25, (i) => `NEEDLE ${i + 1}\n`),
  );
  fs.writeFileSync(
    path.join(root, "huge.ml"),
    repeat(700, (i) => `${String(i + 1).padStart(4, " ")}: ${"x".repeat(90)}\n`),
  );
  fs.writeFileSync(path.join(root, "code.go"), "package main\nfunc GOFUNC() {}\n");
  fs.writeFileSync(path.join(root, "blob.bin"), "GOFUNC\0binary\n");
  fs.writeFileSync(path.join(root, ".env"), "ENVSECRET_TOKEN=do-not-leak\n");
  fs.writeFileSync(path.join(root, ".env.example"), "ENVSECRET_TOKEN=\n");
  const build = path.join(root, "_build");
  fs.mkdirSync(build);
  fs.writeFileSync(path.join(build, "junk.ml"), 'let _ = "BUILDONLY_TOKEN"\n');
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "selftest_outside_"));
  const secret = path.join(outside, "outside.txt");
  fs.writeFileSync(secret, "EXTERNAL_SECRET\n");
  fs.symlinkSync(secret, path.join(root, "link_out"));
});

test("rejects absolute paths", () => {
  expect(resolve({ root, path: "/etc/passwd" }).ok).toBe(false);
});

test("rejects .. escapes", () => {
  expect(resolve({ root, path: "../escape" }).ok).toBe(false);
});

test("accepts an in-repo file", () => {
  expect(resolve({ root, path: "big.ml" }).ok).toBe(true);
});

test(".env cannot be resolved", () => {
  expect(resolve({ root, path: ".env" }).ok).toBe(false);
});

test(".env cannot be read", async () => {
  const tool = readFileSlice({ root });
  const result = await invokeTool(tool, {
    path: ".env",
    start_line: 1,
    line_count: 5,
  });
  expect(result.ok).toBe(false);
});

test("_build files cannot be read", async () => {
  const tool = readFileSlice({ root });
  const result = await invokeTool(tool, {
    path: "_build/junk.ml",
    start_line: 1,
    line_count: 5,
  });
  expect(result.ok).toBe(false);
});

test(".env.example stays allowed", () => {
  expect(resolve({ root, path: ".env.example" }).ok).toBe(true);
});

test("list_files hides secrets and shows .env.example", async () => {
  const tool = all({ root })[0]!;
  const result = await invokeTool(tool, { dir: "." });
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.value.includes(".env (")).toBe(false);
  expect(result.value.includes("_build")).toBe(false);
  expect(result.value.includes(".env.example")).toBe(true);
});

test("read_file_slice refuses a symlink escaping root", async () => {
  const tool = readFileSlice({ root });
  const result = await invokeTool(tool, {
    path: "link_out",
    start_line: 1,
    line_count: 5,
  });
  expect(result.ok).toBe(false);
});

test("search does not follow the escaping symlink", async () => {
  const tool = searchText({ root });
  const result = await invokeTool(tool, { query: "EXTERNAL_SECRET" });
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.value.includes("0 of 0 matches")).toBe(true);
});

test("search does not descend into _build", async () => {
  const tool = searchText({ root });
  const result = await invokeTool(tool, { query: "BUILDONLY_TOKEN" });
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.value.includes("0 of 0 matches")).toBe(true);
});

test("read_file accepts a Reasonix-style range", async () => {
  const tool = readFile({ root });
  const result = await invokeTool(tool, { path: "big.ml", range: "10-12" });
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.value.includes("lines 10-12 of 300")).toBe(true);
  expect(result.value.includes("    10|")).toBe(true);
  expect(result.value.includes("missing 1-9 and 13-300")).toBe(true);
});

test("read_file rejects malformed range", async () => {
  const tool = readFile({ root });
  for (const range of ["10abc-12", "1.5-3", "10-", "-12"]) {
    const result = await invokeTool(tool, { path: "big.ml", range });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toBe(
        'range must look like "A-B" with 1-based line numbers',
      );
    }
  }
});

test("read_file_slice clamps and reports completeness", async () => {
  const tool = readFileSlice({ root });
  const result = await invokeTool(tool, {
    path: "big.ml",
    start_line: 1,
    line_count: 999,
  });
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(lines(result.value)).toBeLessThanOrEqual(maxSliceLines + 1);
  expect(result.value.includes("file_complete=false")).toBe(true);
  expect(result.value.includes("next_start_line=151")).toBe(true);
  expect(result.value.includes("of 300")).toBe(true);
});

test("small file reads whole to EOF", async () => {
  const tool = readFile({ root });
  const result = await invokeTool(tool, { path: "a.ml" });
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.value.includes("lines 1-35 of 35")).toBe(true);
  expect(result.value.includes("file_complete=true")).toBe(true);
  expect(result.value.includes("chars=")).toBe(true);
});

test("oversize file is partial with next_start_line", async () => {
  const tool = readFile({ root });
  const result = await invokeTool(tool, { path: "huge.ml" });
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.value.includes("file_complete=false")).toBe(true);
  expect(result.value.includes("next_start_line=")).toBe(true);
  expect(lines(result.value)).toBeLessThan(700);
});

test("search_text caps matches and reports totals", async () => {
  const tool = searchText({ root });
  const result = await invokeTool(tool, { query: "NEEDLE" });
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(lines(result.value)).toBeLessThanOrEqual(maxSearchMatches + 1);
  expect(result.value.includes("of 60 matches")).toBe(true);
  expect(result.value.includes("truncated=true")).toBe(true);
});

test("search_text finds .go and skips binary", async () => {
  const tool = searchText({ root });
  const result = await invokeTool(tool, { query: "GOFUNC" });
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.value.includes("code.go:")).toBe(true);
  expect(result.value.includes("blob.bin")).toBe(false);
});

test("list_files states completeness", async () => {
  const tool = all({ root })[0]!;
  const result = await invokeTool(tool, { dir: "." });
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.value.includes("big.ml")).toBe(true);
  expect(result.value.includes("entries; truncated=")).toBe(true);
});

test("default all is read-only", () => {
  const names = all({ root }).map((t) => t.spec.name);
  expect(names.includes("write_file")).toBe(false);
});

test("allow_writing adds write_file", () => {
  const names = all({ root, allowWriting: true }).map((t) => t.spec.name);
  expect(names.includes("write_file")).toBe(true);
});

test("write_file creates and reads back", async () => {
  const wf = writeFile({ root });
  const rf = readFile({ root });
  const writeResult = await invokeTool(wf, {
    path: "notes/out.txt",
    content: "hello\n",
  });
  expect(writeResult.ok).toBe(true);
  if (!writeResult.ok) return;
  expect(writeResult.value.includes("created notes/out.txt")).toBe(true);
  const readResult = await invokeTool(rf, { path: "notes/out.txt" });
  expect(readResult.ok).toBe(true);
  if (!readResult.ok) return;
  expect(readResult.value.includes("hello")).toBe(true);
});

test("write_file refuses .env and absolute paths", async () => {
  const wf = writeFile({ root });
  expect(
    (await invokeTool(wf, { path: ".env", content: "SECRET=1\n" })).ok,
  ).toBe(false);
  expect(
    (await invokeTool(wf, { path: "/tmp/out.txt", content: "no\n" })).ok,
  ).toBe(false);
});

test("tool failures return errors through dispatch", async () => {
  const tools = all({ root });
  const msg = await dispatch(
    tools,
    toolCallFromWire("c1", "read_file", '{"path":".env"}'),
  );
  expect(msg.role).toBe("tool");
  if (msg.role !== "tool") return;
  expect(msg.content.startsWith("error:")).toBe(true);
});
