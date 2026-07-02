import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

export function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
}

function runGit(repoRoot: string, args: string[]): void {
  const result = spawnSync("git", args, {
    cwd: repoRoot,
    encoding: "utf8",
  });
  if (result.status !== 0) {
    throw new Error(
      `git ${args.join(" ")} failed: ${result.stderr ?? result.stdout ?? ""}`,
    );
  }
}

export function addDetachedWorktree(
  repoRoot: string,
  workerRoot: string,
): void {
  runGit(repoRoot, ["worktree", "add", "--detach", workerRoot, "HEAD"]);
}

export function removeWorktree(repoRoot: string, workerRoot: string): void {
  spawnSync(
    "git",
    ["worktree", "remove", "--force", workerRoot],
    { cwd: repoRoot, stdio: "ignore" },
  );
}

export function repoRootFromHere(here: string): string {
  return join(here, "../..");
}

export function promptPath(repoRoot: string): string {
  return join(repoRoot, "prompts/coding_worker/patch_proposal.md");
}
