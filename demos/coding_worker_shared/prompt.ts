import { readFileSync } from "node:fs";

function indexFrom(sub: string, s: string, start: number): number {
  const n = sub.length;
  for (let i = Math.max(0, start); i + n <= s.length; i++) {
    if (s.slice(i, i + n) === sub) return i;
  }
  return -1;
}

export function loadPair(path: string): [system: string, task: string] {
  const content = readFileSync(path, "utf8");
  const after = (sub: string, s: string): string | null => {
    const i = indexFrom(sub, s, 0);
    if (i < 0) return null;
    return s.slice(i + sub.length);
  };
  const before = (sub: string, s: string): string | null => {
    const i = indexFrom(sub, s, 0);
    if (i < 0) return null;
    return s.slice(0, i);
  };

  const rest = after("@@SYSTEM@@", content);
  if (rest == null) {
    throw new Error(`Prompt.loadPair: missing @@SYSTEM@@ in ${path}`);
  }
  const taskPart = after("@@TASK@@", rest);
  if (taskPart == null) {
    throw new Error(`Prompt.loadPair: missing @@TASK@@ in ${path}`);
  }
  const systemPart = before("@@TASK@@", rest) ?? rest;
  return [systemPart.trim(), taskPart.trim()];
}

export function fill(
  bindings: Record<string, string>,
  s: string,
): string {
  let out = s;
  for (const [key, value] of Object.entries(bindings)) {
    out = out.split(`{{${key}}}`).join(value);
  }
  return out;
}

export function contains(sub: string, s: string): boolean {
  if (sub.length === 0) return true;
  return s.includes(sub);
}
