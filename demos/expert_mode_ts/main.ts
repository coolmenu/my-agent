#!/usr/bin/env bun
/**
 * expert_mode_ts — port of demos/expert_mode/main.ml (offline)
 *
 *   bun demos/expert_mode_ts/main.ts [request words...]
 *
 * Loads prompts/experts/*.md, selects experts, renders task prompts, simulates outputs.
 */

import { expert } from "@my-agent/core";

const expertsDir = "prompts/experts";

const defaultRequest =
  "Help me design an Expert mode for my_agent: explain how experts are loaded, how the harness routes work, and what a demo should show.";

const request =
  process.argv.length > 2 ? process.argv.slice(2).join(" ") : defaultRequest;

const experts = expert.loadDir(expertsDir);
if (experts instanceof Error) {
  console.error(`expert_mode: ${experts.message}`);
  process.exit(1);
}

const expertPlan = expert.plan({ maxExperts: 4, request, experts });

console.log(`Loaded experts: ${experts.length}`);
console.log(
  `Selected experts: ${expertPlan.selected.map((e) => e.name).join(", ")}\n`,
);

console.log("=== Specialist prompts that a real harness would run ===");
expertPlan.tasks.forEach((task, index) => {
  console.log(`\n--- task ${index + 1} ---\n${expert.renderTaskPrompt(task)}`);
});

const outputs = expertPlan.tasks.map(
  (task) => [task, expert.simulateTask(task)] as const,
);

console.log("\n=== Offline aggregation ===");
console.log(expert.aggregate(expertPlan, [...outputs]));
