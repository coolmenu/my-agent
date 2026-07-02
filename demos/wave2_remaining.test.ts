import { expect, test } from "bun:test";
import fs from "node:fs";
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

test("symbol_grounding_ts warn fixture lands OpenAI.Chat.Completions in warn", () => {
  const chapter = "demos/symbol_grounding/fixtures/warn_chapter.md";
  const trace = "demos/symbol_grounding/fixtures/warn_trace.jsonl";
  const base = "warn_chapter";
  const reportPath = join(root, `demos/symbol_grounding/report_${base}.json`);

  const { status } = runDemo([
    "demos/symbol_grounding_ts/main.ts",
    chapter,
    trace,
  ]);
  expect(status).toBe(0);

  const report = JSON.parse(fs.readFileSync(reportPath, "utf8")) as {
    summary: { warn: number; fail: number };
    symbols: Array<{ symbol: string; verdict: string }>;
  };
  expect(report.summary.fail).toBe(0);
  expect(report.summary.warn).toBe(1);
  const sym = report.symbols.find((s) => s.symbol === "OpenAI.Chat.Completions");
  expect(sym?.verdict).toBe("warn");
});

test("symbol_grounding_ts exits 1 when chapter cites missing symbol", () => {
  const chapter = join(root, "demos/symbol_grounding/fixtures/fail_chapter.md");
  const trace = join(root, "demos/symbol_grounding/fixtures/warn_trace.jsonl");
  fs.writeFileSync(
    chapter,
    "This cites `Context.Summarize`, which does not exist in library source.\n",
  );
  const { status } = runDemo([
    "demos/symbol_grounding_ts/main.ts",
    chapter,
    trace,
  ]);
  fs.unlinkSync(chapter);
  expect(status).toBe(1);
});

test("expert_mode_ts offline selects engineering for default request", () => {
  const { status, stdout } = runDemo(["demos/expert_mode_ts/main.ts"]);
  expect(status).toBe(0);
  expect(stdout).toContain("Loaded experts:");
  expect(stdout).toContain("Engineering Expert");
  expect(stdout).toContain("# Expert Mode Offline Report");
});

test("writing_grounding_ts dry assembles corpus audit prompt", () => {
  const { status, stdout } = runDemo([
    "demos/writing_grounding_ts/main.ts",
    "demos/writing_grounding/sample_draft.md",
    "pro",
    "dry",
  ]);
  expect(status).toBe(0);
  expect(stdout).toContain("[dry] tool count=4");
  expect(stdout).toContain("sample_corpus");
  expect(stdout).toContain("可核查的说法");
});
