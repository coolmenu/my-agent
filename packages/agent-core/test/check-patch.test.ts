import { expect, test } from "bun:test";
import { execaSync } from "execa";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  checkPatchTool,
  inWorktree,
  mutationFailed,
  profileOfString,
  resultToJson,
  run,
} from "../src/check-patch";
import { dispatch } from "../src/tool";
import { toolCallFromWire } from "../src/chat";

function createTempGitRepo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "check_patch_"));
  execaSync("git", ["init"], { cwd: dir });
  execaSync("git", ["config", "user.email", "test@example.com"], { cwd: dir });
  execaSync("git", ["config", "user.name", "test"], { cwd: dir });
  fs.writeFileSync(path.join(dir, "foo.txt"), "hello\n");
  execaSync("git", ["add", "foo.txt"], { cwd: dir });
  execaSync("git", ["commit", "-m", "init"], { cwd: dir });
  return dir;
}

function worktreeEntries(): string[] {
  const root = "/tmp/my_agent_check_patch";
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root).filter((e) => e.startsWith("wt_"));
}

test("profileOfString parses runtest and build", () => {
  expect(profileOfString("runtest")).toBe("runtest");
  expect(profileOfString("build")).toBe("build");
  expect(profileOfString("nope")).toBeNull();
});

test("resultToJson serializes stages", () => {
  const json = resultToJson({
    ok: false,
    profile: "runtest",
    stages: [
      ["apply_check", false],
    ],
    firstFailedStage: "apply_check",
    errorExcerpt: "bad patch",
    elapsedMs: 12,
  });
  expect(json.ok).toBe(false);
  expect(json.profile).toBe("runtest");
  expect(json.first_failed_stage).toBe("apply_check");
  expect(json.error_excerpt).toBe("bad patch");
});

test("invalid diff fails at apply_check", async () => {
  const repo = createTempGitRepo();
  const result = await run({
    baseRoot: repo,
    diff: "this is not a valid unified diff\n",
    profile: "runtest",
  });
  expect(result.ok).toBe(false);
  expect(result.firstFailedStage).toBe("apply_check");
});

test("mutation failure stops before runtest", async () => {
  const repo = createTempGitRepo();
  const result = await inWorktree({
    baseRoot: repo,
    profile: "runtest",
    mutate: () =>
      mutationFailed({ stage: "structured_edit", error: "planned failure" }),
  });
  expect(result.ok).toBe(false);
  expect(result.firstFailedStage).toBe("structured_edit");
  expect(result.stages.some(([s]) => s === "runtest")).toBe(false);
});

test("cleanup removes worktree after failure", async () => {
  const repo = createTempGitRepo();
  await run({
    baseRoot: repo,
    diff: "garbage\n",
    profile: "runtest",
  });
  expect(worktreeEntries()).toEqual([]);
});

test("error excerpt truncates long output", async () => {
  const repo = createTempGitRepo();
  const result = await inWorktree({
    baseRoot: repo,
    profile: "runtest",
    mutate: () =>
      mutationFailed({
        stage: "structured_edit",
        error: "x".repeat(2000),
      }),
  });
  expect(result.errorExcerpt.length).toBeLessThan(2000);
  expect(result.errorExcerpt.includes("…(truncated)")).toBe(true);
});

test("checkPatchTool returns JSON truth for invalid diff", async () => {
  const repo = createTempGitRepo();
  const tool = checkPatchTool({ baseRoot: repo });
  const parsed = tool.parse({ diff: "not a patch\n" });
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) return;
  const result = await tool.invoke(parsed.value);
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  const json = JSON.parse(result.value) as {
    ok: boolean;
    first_failed_stage: string | null;
  };
  expect(json.ok).toBe(false);
  expect(json.first_failed_stage).toBe("apply_check");
});

test("checkPatchTool missing diff fails through dispatch", async () => {
  const repo = createTempGitRepo();
  const tool = checkPatchTool({ baseRoot: repo });
  const msg = await dispatch([tool], toolCallFromWire("c1", "check_patch", "{}"));
  expect(msg.role).toBe("tool");
  if (msg.role !== "tool") return;
  expect(msg.content.startsWith("error:")).toBe(true);
});
