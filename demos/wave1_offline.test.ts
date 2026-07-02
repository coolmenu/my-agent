import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

const root = join(import.meta.dir, "..");

function runDemo(relativePath: string): { status: number | null; stdout: string } {
  const path = join(root, relativePath);
  const result = spawnSync("bun", [path], {
    encoding: "utf8",
    cwd: root,
  });
  return { status: result.status, stdout: result.stdout ?? "" };
}

function parseJsonBlocks(stdout: string): unknown[] {
  return stdout
    .trim()
    .split(/\n(?=\{)/)
    .filter((block) => block.trim().length > 0)
    .map((block) => JSON.parse(block) as unknown);
}

test("context_plan_over_budget_ts offline demo passes", () => {
  const { status, stdout } = runDemo("demos/context_plan_over_budget_ts/main.ts");
  expect(status).toBe(0);
  for (const block of parseJsonBlocks(stdout)) {
    expect((block as { passed: boolean }).passed).toBe(true);
  }
});

test("context_tool_result_externalize_ts offline demo passes", () => {
  const { status, stdout } = runDemo(
    "demos/context_tool_result_externalize_ts/main.ts",
  );
  expect(status).toBe(0);
  for (const block of parseJsonBlocks(stdout)) {
    expect((block as { passed: boolean }).passed).toBe(true);
  }
});

test("memory_update_ts offline demo passes", () => {
  const { status, stdout } = runDemo("demos/memory_update_ts/main.ts");
  expect(status).toBe(0);
  const block = JSON.parse(stdout) as { passed: boolean };
  expect(block.passed).toBe(true);
});
