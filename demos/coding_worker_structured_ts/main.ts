#!/usr/bin/env bun
/**
 * coding_worker_structured_ts — port of demos/coding_worker_structured/main.ml
 *
 *   bun demos/coding_worker_structured_ts/main.ts [flash|pro] [dry]
 *
 * Env (live run): DEEPSEEK_API_KEY
 * Output: /tmp/my_agent_coding_worker_structured/trace_<model>.jsonl
 */

import fs from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  all,
  createOpenAIChatClient,
  deepseekProfile,
  runLoop,
  selectModel,
  structuredEdit,
  system,
  user,
  withTrace,
} from "@my-agent/core";
import { contains, fill, loadPair } from "../coding_worker_shared/prompt";
import {
  acceptance,
  scope,
  seditFormat,
  structuredEditClauseDetailed,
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
const outputDir = "/tmp/my_agent_coding_worker_structured";

function parseArgs(argv: string[]): { dry: boolean; modelArg: string } {
  const dry = argv.includes("dry");
  const modelArg = argv.find((a) => a !== "dry") ?? "flash";
  return { dry, modelArg };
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

const { dry, modelArg } = parseArgs(process.argv.slice(2));
const { tag: modelTag, model } = modelOf(modelArg);

const [systemRaw, taskTemplate] = loadPair(promptPath(repoRoot));
const bindings = {
  task: taskBody,
  scope,
  acceptance,
  verify_tool: structuredEditClauseDetailed,
  change_format: seditFormat,
};
const systemPrompt = fill(bindings, systemRaw);
const task = fill(bindings, taskTemplate);

ensureDir(outputDir);
const workerRoot = join(outputDir, `worker_root_${modelTag}_${process.pid}`);
addDetachedWorktree(repoRoot, workerRoot);

try {
  const tools = [
    ...all({ root: workerRoot }),
    structuredEdit.structuredEditTool({ baseRoot: repoRoot }),
  ];

  if (dry) {
    console.log(`[dry] model=${modelTag} worker_root=${workerRoot}`);
    console.log(`[dry] tool count=${tools.length} (repo tools + structured_edit)`);
    console.log(
      `[dry] system mentions: structured_edit=${contains("structured_edit", systemPrompt)}  unified diff=${contains("unified diff", systemPrompt)}  structured edits=${contains("structured edits", systemPrompt)}`,
    );
    console.log(`[dry] task head:\n${task.slice(0, 220)} …`);
  } else {
    console.log(`[worker_root] ${workerRoot} (clean worktree, removed after run)`);
    const apiKey = Bun.env.DEEPSEEK_API_KEY;
    if (!apiKey) {
      console.error("error: DEEPSEEK_API_KEY not set");
      process.exit(2);
    }
    const tracePath = join(outputDir, `trace_${modelTag}.jsonl`);
    const outputPath = join(outputDir, `output_${modelTag}.md`);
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
    fs.writeFileSync(outputPath, outcome.final.content ?? "(no answer)", "utf8");
    console.log(`[${modelTag}] stop=${outcome.stopReason} steps=${outcome.steps}`);
    console.log(
      `[tokens] ${outcome.final.usage.promptTokens} in / ${outcome.final.usage.completionTokens} out / ${outcome.final.usage.totalTokens} total`,
    );
    console.log(`[trace]  ${tracePath}\n[output] ${outputPath}`);
  }
} finally {
  removeWorktree(repoRoot, workerRoot);
}
