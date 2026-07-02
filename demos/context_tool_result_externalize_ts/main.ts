#!/usr/bin/env bun
/**
 * context_tool_result_externalize_ts — offline port of demos/context_tool_result_externalize/main.ml
 *
 *   bun demos/context_tool_result_externalize_ts/main.ts
 */

import {
  createStore,
  defaultBudget,
  get,
  maybeExternalize,
  ofHistory,
  plan,
  toolCallFromWire,
  toolResult,
} from "@my-agent/core";

const demoThresholdChars = 8000;
const demoPreviewChars = 1024;

function payload(chars: number): string {
  const head =
    "[synthetic tool result] large search/log payload for the externalize demo\n";
  if (chars <= head.length) return head.slice(0, chars);
  const unit =
    "  lib/foo.ml:42: matched filler line to reach the target payload size\n";
  const bodyLen = chars - head.length;
  const reps = Math.floor(bodyLen / unit.length) + 1;
  const body = unit.repeat(reps).slice(0, bodyLen);
  return head + body;
}

function planOf(content: string) {
  const call = toolCallFromWire("call_1", "big_tool", "{}");
  return plan({
    policy: { kind: "full" },
    budget: defaultBudget,
    items: ofHistory([
      { role: "assistant", content: null, toolCalls: [call] },
      toolResult("call_1", content),
    ]),
  });
}

function report(size: number): boolean {
  const full = payload(size);
  const inlinePlan = planOf(full);
  const store = createStore();
  const decision = maybeExternalize({
    store,
    step: 2,
    callIndex: 1,
    maxInlineChars: demoThresholdChars,
    previewChars: demoPreviewChars,
    content: full,
  });

  let afterContent: string;
  let externalized: boolean;
  let refId: string | null = null;
  let previewChars: number;

  if (decision.kind === "inline") {
    afterContent = decision.content;
    externalized = false;
    previewChars = decision.content.length;
  } else {
    afterContent = decision.content;
    externalized = true;
    refId = decision.refId;
    previewChars = decision.previewChars;
  }

  const afterPlan = planOf(afterContent);
  const storeRoundtripOk =
    refId == null ? true : get(store, refId) === full;
  const loopWould = size > defaultBudget.maxToolResultChars;
  const passed =
    externalized === size > demoThresholdChars &&
    (!externalized ||
      (afterPlan.externalizedItems.length === 1 &&
        storeRoundtripOk &&
        previewChars <= demoPreviewChars));

  console.log(
    JSON.stringify(
      {
        case: "context_tool_result_externalize",
        variant: `${size}_chars`,
        full_chars: size,
        demo_threshold_chars: demoThresholdChars,
        loop_default_threshold_chars: defaultBudget.maxToolResultChars,
        externalized,
        ref_id: refId,
        preview_chars: previewChars,
        store_roundtrip_ok: storeRoundtripOk,
        inline_estimated_prompt_tokens: inlinePlan.estimatedPromptTokens,
        externalized_estimated_prompt_tokens: afterPlan.estimatedPromptTokens,
        saved_tokens:
          inlinePlan.estimatedPromptTokens -
          afterPlan.estimatedPromptTokens,
        externalized_items_after: afterPlan.externalizedItems.length,
        loop_default_would_externalize: loopWould,
        offline_pass_predicate:
          "externalized iff over demo threshold; full text round-trips from store; preview within limit",
        passed,
      },
      null,
      2,
    ),
  );
  return passed;
}

for (const size of [1000, 50_000, 100_000]) {
  if (!report(size)) process.exit(1);
}
