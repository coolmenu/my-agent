#!/usr/bin/env bun
/**
 * context_plan_over_budget_ts — offline port of demos/context_plan_over_budget/main.ml
 *
 *   bun demos/context_plan_over_budget_ts/main.ts
 */

import {
  defaultBudget,
  ofHistory,
  plan,
  system,
  user,
  type ContextItem,
  type ContextPlan,
} from "@my-agent/core";

const instruction = system("stable project instruction.");
const requirement = user(`IMPORTANT REQUIREMENT: ${".".repeat(100_000)}`);
const history = [instruction, requirement];

const tight = { ...defaultBudget, maxPromptTokens: 1000 };

function pinRequirement(items: ContextItem[]): ContextItem[] {
  return items.map((it) =>
    it.content === requirement
      ? { ...it, retention: { kind: "pinned" as const } }
      : it,
  );
}

function pinnedVisible(p: ContextPlan): boolean {
  return p.messages.includes(requirement);
}

function report(variant: string, p: ContextPlan): boolean {
  const overBudget = p.estimatedPromptTokens > tight.maxPromptTokens;
  const noticePresent = p.notices.some((n) => n.startsWith("over budget"));
  const visible = pinnedVisible(p);
  const passed = overBudget && noticePresent && visible;
  console.log(
    JSON.stringify(
      {
        case: "context_plan_over_budget",
        variant,
        estimated_prompt_tokens: p.estimatedPromptTokens,
        budget_prompt_tokens: tight.maxPromptTokens,
        over_budget: overBudget,
        over_budget_notice_present: noticePresent,
        messages_in_request: p.messages.length,
        dropped_items: p.dropped.length,
        pinned_requirement_visible: visible,
        notices: p.notices,
        offline_pass_predicate: "over_budget && notice && pinned_visible",
        passed,
      },
      null,
      2,
    ),
  );
  return passed;
}

const items = pinRequirement(ofHistory(history));
const allPassed = [
  report("full", plan({ policy: { kind: "full" }, budget: tight, items })),
  report(
    "pinned_recent_4",
    plan({
      policy: { kind: "pinned_recent", recentMessages: 4 },
      budget: tight,
      items,
    }),
  ),
].every(Boolean);

if (!allPassed) process.exit(1);
