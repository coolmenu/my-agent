#!/usr/bin/env bun
/**
 * coding_worker_p0_ts — port of demos/coding_worker_p0/main.ml
 *
 *   bun demos/coding_worker_p0_ts/main.ts [flash|pro] [tool|sedit] [dry]
 *
 * Env (live run): DEEPSEEK_API_KEY
 * Output: /tmp/my_agent_coding_worker_p0/trace_<tag>.jsonl, output_<tag>.md
 */

import fs from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  all,
  checkPatch,
  createOpenAIChatClient,
  deepseekProfile,
  runLoop,
  selectModel,
  structuredEdit,
  system,
  user,
  withTrace,
  type AgentTool,
} from "@my-agent/core";
import { contains, fill, loadPair } from "../coding_worker_shared/prompt";
import {
  acceptance,
  checkPatchClause,
  diffFormat,
  scope,
  seditFormat,
  structuredEditClause,
  taskBody,
} from "../coding_worker_shared/task";
import {
  addDetachedWorktree,
  ensureDir,
  promptPath,
  removeWorktree,
  repoRootFromHere,
} from "../coding_worker_shared/worktree";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = repoRootFromHere(here);
const outputDir = "/tmp/my_agent_coding_worker_p0";

type Mode = "baseline" | "check_patch" | "sedit";

function parseArgs(argv: string[]): {
  dry: boolean;
  mode: Mode;
  modelArg: string;
} {
  const flags = new Set(argv);
  const dry = flags.has("dry");
  let mode: Mode = "baseline";
  if (flags.has("sedit")) mode = "sedit";
  else if (flags.has("tool")) mode = "check_patch";
  const modelArg =
    argv.find((a) => a !== "dry" && a !== "tool" && a !== "sedit") ?? "flash";
  return { dry, mode, modelArg };
}

function modelOf(modelArg: string): { tag: string; model: string } {
  if (modelArg === "pro") {
    return {
      tag: "pro",
      model: selectModel(deepseekProfile, {
        kind: "executor_turn",
        difficulty: "hard",
      }),
    };
  }
  return {
    tag: "flash",
    model: selectModel(deepseekProfile, {
      kind: "executor_turn",
      difficulty: "routine",
    }),
  };
}

function modeName(mode: Mode): string {
  switch (mode) {
    case "baseline":
      return "baseline";
    case "check_patch":
      return "check_patch";
    case "sedit":
      return "sedit";
  }
}

function tagFor(mode: Mode, modelTag: string): string {
  switch (mode) {
    case "baseline":
      return modelTag;
    case "check_patch":
      return `${modelTag}_tool`;
    case "sedit":
      return `${modelTag}_sedit`;
  }
}

const { dry, mode, modelArg } = parseArgs(process.argv.slice(2));
const { tag: modelTag, model } = modelOf(modelArg);
const tag = tagFor(mode, modelTag);

const [systemRaw, taskTemplate] = loadPair(promptPath(repoRoot));
const verifyAndFormat =
  mode === "baseline"
    ? { verifyTool: "", changeFormat: diffFormat }
    : mode === "check_patch"
      ? { verifyTool: checkPatchClause, changeFormat: diffFormat }
      : { verifyTool: structuredEditClause, changeFormat: seditFormat };

const bindings = {
  task: taskBody,
  scope,
  acceptance,
  verify_tool: verifyAndFormat.verifyTool,
  change_format: verifyAndFormat.changeFormat,
};
const systemPrompt = fill(bindings, systemRaw);
const task = fill(bindings, taskTemplate);

ensureDir(outputDir);
const workerRoot = join(outputDir, `worker_root_${tag}_${process.pid}`);
addDetachedWorktree(repoRoot, workerRoot);

try {
  const tools: AgentTool[] = [
    ...all({ root: workerRoot }),
    ...(mode === "check_patch"
      ? [checkPatch.checkPatchTool({ baseRoot: repoRoot })]
      : mode === "sedit"
        ? [structuredEdit.structuredEditTool({ baseRoot: repoRoot })]
        : []),
  ];

  if (dry) {
    console.log(`[dry] mode=${modeName(mode)} model=${modelTag} worker_root=${workerRoot}`);
    console.log(`[dry] tool count=${tools.length}`);
    console.log(
      `[dry] system mentions: check_patch=${contains("check_patch", systemPrompt)} structured_edit=${contains("structured_edit", systemPrompt)}`,
    );
    console.log(
      `[dry] change format asks: unified diff=${contains("unified diff", systemPrompt)}  structured edits=${contains("structured edits", systemPrompt)}`,
    );
    console.log(
      `[dry] residual 'diff' anywhere in system (sedit must be false): ${contains("diff", systemPrompt)}`,
    );
    console.log(`[dry] task head:\n${task.slice(0, 220)} …`);
  } else {
    console.log(`[worker_root] ${workerRoot} (clean worktree, removed after run)`);
    const apiKey = Bun.env.DEEPSEEK_API_KEY;
    if (!apiKey) {
      console.error("error: DEEPSEEK_API_KEY not set");
      process.exit(2);
    }
    const tracePath = join(outputDir, `trace_${tag}.jsonl`);
    const outputPath = join(outputDir, `output_${tag}.md`);
    const client = createOpenAIChatClient({
      apiKey,
      baseURL: "https://api.deepseek.com",
    });
    const result = await withTrace({ path: tracePath }, async (trace) =>
      runLoop({
        trace,
        client,
        model,
        tools,
        messages: [system(systemPrompt), user(task)],
        maxSteps: 18,
        temperature: 0.2,
      }),
    );
    if (!result.ok) {
      console.error("[error]", result.error);
      console.error(`[trace] ${tracePath}`);
      process.exit(1);
    }
    const outcome = result.value;
    const answer = outcome.final.content ?? "(no answer)";
    fs.writeFileSync(outputPath, answer, "utf8");
    console.log(`[${tag}] stop=${outcome.stopReason} steps=${outcome.steps}`);
    console.log(
      `[tokens] ${outcome.final.usage.promptTokens} in / ${outcome.final.usage.completionTokens} out / ${outcome.final.usage.totalTokens} total`,
    );
    console.log(`[trace]  ${tracePath}\n[output] ${outputPath}`);
  }
} finally {
  removeWorktree(repoRoot, workerRoot);
}
