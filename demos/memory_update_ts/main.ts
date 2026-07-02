#!/usr/bin/env bun
/**
 * memory_update_ts — offline port of demos/memory_update/main.ml
 *
 *   bun demos/memory_update_ts/main.ts
 */

import {
  active,
  emptyMemory,
  recall,
  stringOfProvenance,
  stringOfWriteResult,
  write,
  type Provenance,
  type WriteResult,
} from "@my-agent/core";

type WriteSpec = [step: number, key: string, provenance: Provenance, text: string];

const writes: WriteSpec[] = [
  [1, "project.default_model", "model_summarized", "default model is gpt-4o-mini"],
  [2, "project.default_model", "tool_observed", "default model is deepseek-v4-flash"],
  [3, "user.name", "user_confirmed", "user is Li Ming"],
  [4, "user.name", "tool_observed", "user is Alice"],
];

let store = emptyMemory();
const results: Array<[number, string, Provenance, WriteResult]> = [];
for (const [step, key, provenance, text] of writes) {
  const [next, result] = write(store, { key, provenance, step, text });
  store = next;
  results.push([step, key, provenance, result]);
}

function resultAt(step: number): WriteResult | undefined {
  return results.find(([s]) => s === step)?.[3];
}

function resultKind(r: WriteResult): string {
  return r.kind;
}

const write2Superseded = resultAt(2)?.kind === "superseded";
const write4 = resultAt(4);
const write4UserWins =
  write4?.kind === "conflict" &&
  write4.conflict.winner.provenance === "user_confirmed";

const activeTexts = active(store).map((f) => f.text);
const loserInactive = !activeTexts.includes("user is Alice");

const recalledTexts = (budget: number) =>
  recall(store, { budgetFacts: budget }).map((f) => f.text);

const recallOnlyWinners = (() => {
  const texts = recalledTexts(10);
  return (
    texts.includes("default model is deepseek-v4-flash") &&
    texts.includes("user is Li Ming") &&
    !texts.includes("default model is gpt-4o-mini") &&
    !texts.includes("user is Alice")
  );
})();

const passed =
  write2Superseded && write4UserWins && loserInactive && recallOnlyWinners;

console.log(
  JSON.stringify(
    {
      case: "memory_update",
      writes: results.map(([step, key, prov, r]) => ({
        step,
        key,
        provenance: stringOfProvenance(prov),
        result: resultKind(r),
        summary: stringOfWriteResult(r),
      })),
      active: active(store).map((f) => ({
        key: f.key,
        text: f.text,
        provenance: stringOfProvenance(f.provenance),
      })),
      recall_budget_10: recalledTexts(10),
      recall_budget_1: recalledTexts(1),
      offline_pass_predicate:
        "tool>model supersede; user-confirmed wins conflict; loser inactive; recall = winners only",
      passed,
    },
    null,
    2,
  ),
);

if (!passed) process.exit(1);
