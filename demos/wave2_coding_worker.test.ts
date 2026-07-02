import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

const root = join(import.meta.dir, "..");

function runDemo(args: string[]): { status: number | null; stdout: string } {
  const result = spawnSync("bun", args, {
    encoding: "utf8",
    cwd: root,
  });
  return { status: result.status, stdout: result.stdout ?? "" };
}

test("coding_worker_p0_ts dry baseline assembles repo tools only", () => {
  const { status, stdout } = runDemo([
    "demos/coding_worker_p0_ts/main.ts",
    "flash",
    "dry",
  ]);
  expect(status).toBe(0);
  expect(stdout).toContain("[dry] mode=baseline");
  expect(stdout).toContain("tool count=4");
  expect(stdout).toContain("check_patch=false");
  expect(stdout).toContain("structured_edit=false");
});

test("coding_worker_p0_ts dry tool mode includes check_patch clause", () => {
  const { status, stdout } = runDemo([
    "demos/coding_worker_p0_ts/main.ts",
    "flash",
    "tool",
    "dry",
  ]);
  expect(status).toBe(0);
  expect(stdout).toContain("[dry] mode=check_patch");
  expect(stdout).toContain("tool count=5");
  expect(stdout).toContain("check_patch=true");
});

test("coding_worker_p0_ts dry sedit mode includes structured_edit clause", () => {
  const { status, stdout } = runDemo([
    "demos/coding_worker_p0_ts/main.ts",
    "flash",
    "sedit",
    "dry",
  ]);
  expect(status).toBe(0);
  expect(stdout).toContain("[dry] mode=sedit");
  expect(stdout).toContain("tool count=5");
  expect(stdout).toContain("structured_edit=true");
  expect(stdout).toContain("residual 'diff' anywhere in system (sedit must be false): false");
});

test("coding_worker_structured_ts dry run assembles structured_edit", () => {
  const { status, stdout } = runDemo([
    "demos/coding_worker_structured_ts/main.ts",
    "flash",
    "dry",
  ]);
  expect(status).toBe(0);
  expect(stdout).toContain("tool count=5");
  expect(stdout).toContain("structured_edit=true");
  expect(stdout).toContain("structured edits=true");
});
