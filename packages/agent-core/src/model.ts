export type ModelProfile = {
  flash: string;
  pro: string;
};

export const deepseekProfile: ModelProfile = {
  flash: "deepseek-v4-flash",
  pro: "deepseek-v4-pro",
};

export type Difficulty = "routine" | "hard";

export type Workload =
  | { kind: "quick_task" }
  | { kind: "internal_judgment" }
  | { kind: "executor_turn"; difficulty: Difficulty }
  | { kind: "planner" }
  | { kind: "subagent"; name: string; difficulty: Difficulty }
  | { kind: "summarizer" }
  | { kind: "evaluator" };

export function selectModel(profile: ModelProfile, workload: Workload): string {
  switch (workload.kind) {
    case "quick_task":
    case "internal_judgment":
      return profile.flash;
    case "executor_turn":
      return workload.difficulty === "routine" ? profile.flash : profile.pro;
    case "subagent":
      return workload.difficulty === "routine" ? profile.flash : profile.pro;
    case "planner":
    case "summarizer":
    case "evaluator":
      return profile.pro;
  }
}

export function stringOfDifficulty(d: Difficulty): string {
  return d;
}

export function stringOfWorkload(w: Workload): string {
  switch (w.kind) {
    case "quick_task":
      return "quick_task";
    case "internal_judgment":
      return "internal_judgment";
    case "executor_turn":
      return `executor_turn:${w.difficulty}`;
    case "planner":
      return "planner";
    case "subagent":
      return `subagent:${w.name}:${w.difficulty}`;
    case "summarizer":
      return "summarizer";
    case "evaluator":
      return "evaluator";
  }
}
