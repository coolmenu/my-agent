import { expect, test, beforeAll } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { check, locateQuote, ok, type Evidence } from "../src/grounding";

let root = "";

function ev(
  file: string,
  options?: { lines?: [number, number]; quote?: string },
): Evidence {
  return { file, lines: options?.lines, quote: options?.quote };
}

function g(file: string, options?: { lines?: [number, number]; quote?: string }) {
  return check({ root }, ev(file, options));
}

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "grounding_"));
  fs.writeFileSync(
    path.join(root, "note.md"),
    "line one\nline two GOLDEN\nline three\n",
  );
});

test("file + range exist -> ok", () => {
  expect(ok(g("note.md", { lines: [1, 2] }))).toBe(true);
});

test("missing file -> not ok", () => {
  const result = g("nope.md");
  expect(ok(result)).toBe(false);
  expect(result.fileOk).toBe(false);
});

test("range out of bounds -> range_ok=false", () => {
  expect(g("note.md", { lines: [1, 99] }).rangeOk).toBe(false);
});

test("verbatim quote -> ok", () => {
  expect(ok(g("note.md", { quote: "line two GOLDEN" }))).toBe(true);
});

test("absent quote -> quote_ok=false", () => {
  expect(g("note.md", { quote: "NOTHERE" }).quoteOk).toBe(false);
});

test("quote in file but outside range", () => {
  const result = g("note.md", { lines: [1, 1], quote: "GOLDEN" });
  expect(result.quoteOk).toBe(true);
  expect(result.quoteInRange).toBe(false);
});

test("line only (no quote) -> ok", () => {
  expect(ok(g("note.md", { lines: [2, 3] }))).toBe(true);
});

test("quote only (no line) -> ok", () => {
  expect(ok(g("note.md", { quote: "line three" }))).toBe(true);
});

test("path escape rejected -> file_ok=false", () => {
  expect(g("../escape").fileOk).toBe(false);
});

test("empty quote -> quote_ok=false", () => {
  const result = g("note.md", { quote: "" });
  expect(result.quoteOk).toBe(false);
  expect(ok(result)).toBe(false);
});

test("whitespace-only quote -> quote_ok=false", () => {
  expect(g("note.md", { quote: "   " }).quoteOk).toBe(false);
});

test("locate single-line quote -> (2,2)", () => {
  expect(
    locateQuote({ root, file: "note.md", quote: "GOLDEN" }),
  ).toEqual([2, 2]);
});

test("locate line three -> (3,3)", () => {
  expect(
    locateQuote({ root, file: "note.md", quote: "line three" }),
  ).toEqual([3, 3]);
});

test("locate multi-line quote -> (2,3)", () => {
  expect(
    locateQuote({ root, file: "note.md", quote: "GOLDEN\nline three" }),
  ).toEqual([2, 3]);
});

test("locate absent quote -> None", () => {
  expect(
    locateQuote({ root, file: "note.md", quote: "NOTHERE" }),
  ).toBeNull();
});

test("locate in missing file -> None", () => {
  expect(
    locateQuote({ root, file: "nope.md", quote: "GOLDEN" }),
  ).toBeNull();
});

test("locate empty quote -> None", () => {
  expect(
    locateQuote({ root, file: "note.md", quote: "  " }),
  ).toBeNull();
});
