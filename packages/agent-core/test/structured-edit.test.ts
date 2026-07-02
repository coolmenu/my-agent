import { expect, test } from "bun:test";
import {
  applyOne,
  editsOfJson,
  isUnder,
  locate,
  plan,
  type Edit,
} from "../src/structured-edit";

function contains(sub: string, s: string): boolean {
  return s.includes(sub);
}

const content = "let a = 1\nlet b = 2\nlet a_plus = a + 1\n";

test("unique match replaces exactly once", () => {
  const result = applyOne({
    content,
    edit: { file: "x.ml", old: "let b = 2", new: "let b = 20" },
  });
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.value).toBe("let a = 1\nlet b = 20\nlet a_plus = a + 1\n");
});

test("absent snippet -> not_found", () => {
  const result = applyOne({
    content,
    edit: { file: "x.ml", old: "let c = 3", new: "x" },
  });
  expect(result.ok).toBe(false);
  if (result.ok) return;
  expect(contains("not_found", result.error)).toBe(true);
});

test("ambiguous snippet -> multiple_matches", () => {
  const result = applyOne({
    content,
    edit: { file: "x.ml", old: "let a", new: "x" },
  });
  expect(result.ok).toBe(false);
  if (result.ok) return;
  expect(contains("multiple_matches", result.error)).toBe(true);
  expect(contains("2 times", result.error)).toBe(true);
});

test("empty needle -> not_found", () => {
  expect(locate(content, "").kind).toBe("not_found");
});

test("non-overlapping count of repeated needle", () => {
  expect(locate(content, "let a")).toEqual({ kind: "multiple", count: 2 });
});

test("unique needle -> unique", () => {
  expect(locate(content, "let b = 2")).toEqual({ kind: "unique" });
});

const files: Array<[string, string]> = [
  ["a.ml", "let x = 1\nlet y = 2\n"],
  ["b.ml", "let z = 3\n"],
];

const read = (name: string) => {
  const hit = files.find(([k]) => k === name);
  return hit ? { ok: true as const, value: hit[1] } : { ok: false as const, error: `read_error: ${name}` };
};

const e = (file: string, oldPart: string, newPart: string): Edit => ({
  file,
  old: oldPart,
  new: newPart,
});

test("atomic: one bad edit fails the whole batch", () => {
  const result = plan({
    read,
    edits: [e("a.ml", "let x = 1", "let x = 10"), e("a.ml", "NOPE", "x")],
  });
  expect(result.ok).toBe(false);
  if (result.ok) return;
  expect(contains("not_found", result.error)).toBe(true);
});

test("chained: same-file edits apply in sequence on staged content", () => {
  const result = plan({
    read,
    edits: [
      e("a.ml", "let x = 1", "let x = 100"),
      e("a.ml", "let x = 100", "let x = 999"),
    ],
  });
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  const a = result.value.find(([f]) => f === "a.ml");
  expect(a?.[1]).toBe("let x = 999\nlet y = 2\n");
});

test("multi-file batch returns both final contents", () => {
  const result = plan({
    read,
    edits: [
      e("a.ml", "let y = 2", "let y = 20"),
      e("b.ml", "let z = 3", "let z = 30"),
    ],
  });
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.value.find(([f]) => f === "a.ml")?.[1]).toBe(
    "let x = 1\nlet y = 20\n",
  );
  expect(result.value.find(([f]) => f === "b.ml")?.[1]).toBe("let z = 30\n");
});

test("is_under: path equal to root is under", () => {
  expect(isUnder("/s", "/s")).toBe(true);
});

test("is_under: child is under", () => {
  expect(isUnder("/s", "/s/lib/a.ml")).toBe(true);
});

test("is_under: prefix-but-not-boundary is NOT under", () => {
  expect(isUnder("/s/a", "/s/abc")).toBe(false);
});

test("is_under: sibling is NOT under", () => {
  expect(isUnder("/s/a", "/s/b")).toBe(false);
});

test("is_under: trailing-slash root is normalized", () => {
  expect(isUnder("/s/", "/s/a")).toBe(true);
});

test("is_under: outside path is NOT under", () => {
  expect(isUnder("/s", "/other/x")).toBe(false);
});

test("editsOfJson rejects empty edits array", () => {
  const result = editsOfJson({ edits: [] });
  expect(result.ok).toBe(false);
});

test("editsOfJson rejects missing edits", () => {
  expect(editsOfJson({}).ok).toBe(false);
});

test("editsOfJson parses valid edits", () => {
  const result = editsOfJson({
    edits: [{ file: "a.ml", old: "x", new: "y" }],
  });
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.value).toEqual([{ file: "a.ml", old: "x", new: "y" }]);
});

test("parseStructuredEditProfile rejects unknown profile", async () => {
  const { parseStructuredEditProfile } = await import("../src/structured-edit");
  const result = parseStructuredEditProfile({ profile: "nope" });
  expect(result.ok).toBe(false);
});
