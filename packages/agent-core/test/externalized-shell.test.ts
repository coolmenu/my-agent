import { expect, test } from "bun:test";
import {
  createStore,
  get,
  marker,
  maxReadRefChars,
  parseMarker,
  put,
  readRefTool,
  refId,
} from "../src/externalized";

test("refId(2, 1) === ext-s2-c1", () => {
  expect(refId(2, 1)).toBe("ext-s2-c1");
});

test("put then get returns full content", () => {
  const store = createStore();
  put(store, "ext-s1-c0", "payload");
  expect(get(store, "ext-s1-c0")).toBe("payload");
});

test("parseMarker returns ref id from marker line", () => {
  const line = marker("ext-s2-c1", 60000, 1024);
  const content = `preview\n${line}`;
  expect(parseMarker(content)).toBe("ext-s2-c1");
});

test("readRefTool is readOnly and parallelSafe", () => {
  const t = readRefTool(createStore());
  expect(t.readOnly).toBe(true);
  expect(t.parallelSafe).toBe(true);
});

test("read_ref returns first bounded slice and next_offset", async () => {
  const store = createStore();
  put(store, "ext-s2-c1", "A".repeat(20_000));
  const tool = readRefTool(store);
  const result = await tool.invoke({ ref_id: "ext-s2-c1" });
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.value).toContain("read_ref: ref=ext-s2-c1 chars 0-7999 of 20000");
  expect(result.value).toContain("complete=false");
  expect(result.value).toContain("next_offset=8000");
});

test("read_ref supports offset paging", async () => {
  const store = createStore();
  put(store, "ext-s2-c1", "A".repeat(20_000));
  const tool = readRefTool(store);
  const result = await tool.invoke({ ref_id: "ext-s2-c1", offset: 8000 });
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.value).toContain("chars 8000-15999 of 20000");
});

test("read_ref missing ref returns error", async () => {
  const tool = readRefTool(createStore());
  const result = await tool.invoke({ ref_id: "ext-nope" });
  expect(result.ok).toBe(false);
});

test("read_ref clamps negative offset to zero", async () => {
  const store = createStore();
  put(store, "ext-s2-c1", "A".repeat(20_000));
  const tool = readRefTool(store);
  const result = await tool.invoke({ ref_id: "ext-s2-c1", offset: -5 });
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.value).toContain("chars 0-7999 of 20000");
});

test("Chinese content slice does not split characters", async () => {
  const store = createStore();
  const zh = "中".repeat(3000);
  put(store, "ext-zh", zh);
  const tool = readRefTool(store);
  const result = await tool.invoke({ ref_id: "ext-zh" });
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  const body = result.value.split("\n").slice(1).join("\n");
  expect(new TextEncoder().encode(body).length % 3).toBe(0);
  expect(new TextEncoder().encode(body).length).toBeLessThanOrEqual(maxReadRefChars);
});
