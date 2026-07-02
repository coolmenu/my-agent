import { expect, test } from "bun:test";
import {
  deepseekProfile,
  selectModel,
  stringOfDifficulty,
  stringOfWorkload,
} from "../src/model";

const profile = deepseekProfile;

test("quick/internal/routine workloads select flash", () => {
  expect(selectModel(profile, { kind: "quick_task" })).toBe(profile.flash);
  expect(selectModel(profile, { kind: "internal_judgment" })).toBe(
    profile.flash,
  );
  expect(
    selectModel(profile, {
      kind: "executor_turn",
      difficulty: "routine",
    }),
  ).toBe(profile.flash);
  expect(
    selectModel(profile, {
      kind: "subagent",
      name: "writer",
      difficulty: "routine",
    }),
  ).toBe(profile.flash);
});

test("hard/planner/summarizer/evaluator workloads select pro", () => {
  expect(
    selectModel(profile, {
      kind: "executor_turn",
      difficulty: "hard",
    }),
  ).toBe(profile.pro);
  expect(selectModel(profile, { kind: "planner" })).toBe(profile.pro);
  expect(selectModel(profile, { kind: "summarizer" })).toBe(profile.pro);
  expect(selectModel(profile, { kind: "evaluator" })).toBe(profile.pro);
  expect(
    selectModel(profile, {
      kind: "subagent",
      name: "reviewer",
      difficulty: "hard",
    }),
  ).toBe(profile.pro);
});

test("default DeepSeek model strings match documented profile", () => {
  expect(deepseekProfile.flash).toBe("deepseek-v4-flash");
  expect(deepseekProfile.pro).toBe("deepseek-v4-pro");
});

test("string helpers match documented workload labels", () => {
  expect(stringOfDifficulty("routine")).toBe("routine");
  expect(stringOfDifficulty("hard")).toBe("hard");
  expect(stringOfWorkload({ kind: "quick_task" })).toBe("quick_task");
  expect(
    stringOfWorkload({
      kind: "executor_turn",
      difficulty: "hard",
    }),
  ).toBe("executor_turn:hard");
  expect(
    stringOfWorkload({
      kind: "subagent",
      name: "writer",
      difficulty: "routine",
    }),
  ).toBe("subagent:writer:routine");
});
