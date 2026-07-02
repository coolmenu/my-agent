import fs from "node:fs";
import { join } from "node:path";

export type Difficulty = "routine" | "hard";

export type Expert = {
  id: string;
  name: string;
  domain: string;
  triggers: string[];
  difficulty: Difficulty;
  systemPrompt: string;
  outputContract: string | null;
};

export type ExpertTask = {
  expert: Expert;
  objective: string;
};

export type ExpertPlan = {
  request: string;
  selected: Expert[];
  tasks: ExpertTask[];
  aggregationPrompt: string;
};

function difficultyOfString(s: string): Difficulty | Error {
  switch (s.trim().toLowerCase()) {
    case "routine":
      return "routine";
    case "hard":
      return "hard";
    default:
      return new Error(`unknown difficulty ${JSON.stringify(s)}`);
  }
}

function stringOfDifficulty(d: Difficulty): string {
  return d;
}

function splitComma(s: string): string[] {
  return s
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function parseField(line: string): [string, string] | null {
  const i = line.indexOf(":");
  if (i < 0) return null;
  const key = line.slice(0, i).trim().toLowerCase();
  const value = line.slice(i + 1).trim();
  return [key, value];
}

function findFrontmatterEnd(lines: string[]): number | null {
  for (let index = 1; index < lines.length; index++) {
    if (lines[index]?.trim() === "---") return index;
  }
  return null;
}

function readRequired(fields: Map<string, string>, key: string): string | Error {
  const value = fields.get(key);
  if (value == null || value.trim() === "") {
    return new Error(`missing required field ${JSON.stringify(key)}`);
  }
  return value;
}

export function loadFile(path: string): Expert | Error {
  let content: string;
  try {
    content = fs.readFileSync(path, "utf8");
  } catch (e) {
    return new Error(String(e));
  }

  const lines = content.split("\n");
  if (lines[0]?.trim() !== "---") {
    return new Error(`${path}: expected frontmatter starting with ---`);
  }

  const endIndex = findFrontmatterEnd(lines);
  if (endIndex == null) {
    return new Error(`${path}: missing closing frontmatter ---`);
  }

  const frontmatter = lines.slice(1, endIndex);
  const body = lines
    .slice(endIndex + 1)
    .join("\n")
    .trim();

  const fields = new Map<string, string>();
  for (const line of frontmatter) {
    const parsed = parseField(line);
    if (parsed) fields.set(parsed[0], parsed[1]);
  }

  const id = readRequired(fields, "id");
  if (id instanceof Error) return new Error(`${path}: ${id.message}`);
  const name = readRequired(fields, "name");
  if (name instanceof Error) return new Error(`${path}: ${name.message}`);
  const domain = readRequired(fields, "domain");
  if (domain instanceof Error) return new Error(`${path}: ${domain.message}`);

  const triggers = splitComma(fields.get("triggers") ?? "");
  const outputContract = fields.get("output_contract") ?? null;
  const difficultyText = fields.get("difficulty") ?? "routine";
  const difficulty = difficultyOfString(difficultyText);
  if (difficulty instanceof Error) {
    return new Error(`${path}: ${difficulty.message}`);
  }

  return {
    id: id.trim(),
    name: name.trim(),
    domain: domain.trim(),
    triggers,
    difficulty,
    systemPrompt: body,
    outputContract,
  };
}

export function loadDir(dir: string): Expert[] | Error {
  let names: string[];
  try {
    names = fs
      .readdirSync(dir)
      .filter((f) => f.endsWith(".md"))
      .sort();
  } catch (e) {
    return new Error(String(e));
  }

  const experts: Expert[] = [];
  for (const name of names) {
    const loaded = loadFile(join(dir, name));
    if (loaded instanceof Error) return loaded;
    experts.push(loaded);
  }
  return experts;
}

function containsCaseInsensitive(needle: string, haystack: string): boolean {
  const n = needle.trim().toLowerCase();
  const h = haystack.toLowerCase();
  return h.includes(n);
}

function score(request: string, expert: Expert): number {
  const triggerScore = expert.triggers.reduce(
    (acc, trigger) =>
      containsCaseInsensitive(trigger, request) ? acc + 2 : acc,
    0,
  );
  const domainScore = containsCaseInsensitive(expert.domain, request) ? 1 : 0;
  return triggerScore + domainScore;
}

function take<T>(n: number, xs: T[]): T[] {
  return xs.slice(0, Math.max(0, n));
}

export function select(options: {
  maxExperts?: number;
  request: string;
  experts: Expert[];
}): Expert[] {
  const maxExperts = options.maxExperts ?? 3;
  const scored = options.experts
    .map((expert) => [score(options.request, expert), expert] as const)
    .filter(([s]) => s > 0)
    .sort(([aScore, a], [bScore, b]) => {
      if (bScore !== aScore) return bScore - aScore;
      return a.id.localeCompare(b.id);
    });

  if (scored.length === 0) return take(maxExperts, options.experts);
  return take(maxExperts, scored.map(([, expert]) => expert));
}

function taskFor(request: string, expert: Expert): ExpertTask {
  return {
    expert,
    objective: `Handle the ${expert.domain} slice of the request. Stay inside this domain and produce concrete handoff notes for the coordinator.\n\nUser request:\n${request}`,
  };
}

export function plan(options: {
  maxExperts?: number;
  request: string;
  experts: Expert[];
}): ExpertPlan {
  const selected = select(options);
  const tasks = selected.map((expert) => taskFor(options.request, expert));
  const names = selected.map((e) => e.name).join(", ");
  return {
    request: options.request,
    selected,
    tasks,
    aggregationPrompt: `Merge specialist outputs from: ${names}. Resolve conflicts, remove overlap, and return one actionable deliverable.`,
  };
}

export function renderTaskPrompt(task: ExpertTask): string {
  const contract =
    task.expert.outputContract ??
    "Return findings, risks, and next actions.";
  return `# Expert
id: ${task.expert.id}
name: ${task.expert.name}
domain: ${task.expert.domain}
difficulty: ${stringOfDifficulty(task.expert.difficulty)}

# System Prompt
${task.expert.systemPrompt}

# Objective
${task.objective}

# Output Contract
${contract}
`;
}

export function simulateTask(task: ExpertTask): string {
  const contract =
    task.expert.outputContract ?? "findings, risks, next actions";
  return `- expert: ${task.expert.name}\n- domain: ${task.expert.domain}\n- contract: ${contract}\n- handoff: apply this specialist lens to the request and pass concise evidence-backed notes to the coordinator.`;
}

export function aggregate(
  plan: ExpertPlan,
  outputs: ReadonlyArray<readonly [ExpertTask, string]>,
): string {
  const lines: string[] = ["# Expert Mode Offline Report", "", "## Request", plan.request, "", "## Selected Experts"];
  for (const expert of plan.selected) {
    lines.push(
      `- ${expert.name} (${expert.domain}, ${stringOfDifficulty(expert.difficulty)})`,
    );
  }
  lines.push("", "## Aggregation Prompt", plan.aggregationPrompt, "", "## Specialist Outputs");
  for (const [task, output] of outputs) {
    lines.push("", `### ${task.expert.name}`, output);
  }
  return lines.join("\n");
}
