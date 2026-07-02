import { expect, test } from "bun:test";
import { utf8SafePrefix } from "../src/utf8";

test("ASCII prefix respects byte limit", () => {
  expect(utf8SafePrefix("hello", 10)).toBe("hello");
  expect(utf8SafePrefix("hello", 5)).toBe("hello");
  expect(utf8SafePrefix("hello", 3)).toBe("hel");
});

test("Chinese text does not split characters", () => {
  const zh = "中文";
  expect(utf8SafePrefix(zh, 3)).toBe("中");
  expect(utf8SafePrefix(zh, 4)).toBe("中");
  expect(utf8SafePrefix(zh, 5)).toBe("中");
  expect(utf8SafePrefix(zh, 6)).toBe("中文");
});

test("emoji text does not split characters", () => {
  const s = "😀a";
  const prefix = utf8SafePrefix(s, 3);
  expect(prefix).not.toBe("😀".slice(0, 1));
  expect(new TextEncoder().encode(prefix).length).toBeLessThanOrEqual(3);
});

test("limitBytes <= 0 returns empty", () => {
  expect(utf8SafePrefix("中文", 0)).toBe("");
  expect(utf8SafePrefix("中文", -3)).toBe("");
});

test("limit larger than byte length returns original", () => {
  const zh = "中文";
  expect(utf8SafePrefix(zh, 100)).toBe(zh);
});
