import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { ok, err, type Result } from "./result";
import { defineTool, type AgentTool } from "./tool";
import {
  inWorktree,
  mutationFailed,
  mutationOk,
  profileOfString,
  resultToJson,
  type CheckPatchProfile,
  type CheckPatchResult,
} from "./check-patch";

export type Edit = {
  file: string;
  old: string;
  new: string;
};

export type LocateResult =
  | { kind: "unique" }
  | { kind: "not_found" }
  | { kind: "multiple"; count: number };

function countOccurrences(haystack: string, needle: string): number {
  const nl = needle.length;
  const hl = haystack.length;
  if (nl === 0) return 0;
  let acc = 0;
  for (let i = 0; i + nl <= hl; ) {
    if (haystack.slice(i, i + nl) === needle) {
      acc += 1;
      i += nl;
    } else {
      i += 1;
    }
  }
  return acc;
}

export function locate(haystack: string, needle: string): LocateResult {
  const n = countOccurrences(haystack, needle);
  if (n === 0) return { kind: "not_found" };
  if (n === 1) return { kind: "unique" };
  return { kind: "multiple", count: n };
}

export function applyOne(options: {
  content: string;
  edit: Edit;
}): Result<string, string> {
  const { content, edit } = options;
  const found = locate(content, edit.old);
  if (found.kind === "not_found") {
    return err(
      `not_found: \`old\` snippet does not occur in ${edit.file} — re-read the file and copy an exact verbatim snippet`,
    );
  }
  if (found.kind === "multiple") {
    return err(
      `multiple_matches: \`old\` snippet occurs ${found.count} times in ${edit.file} — extend it with surrounding context until it is unique`,
    );
  }
  const nl = edit.old.length;
  const hl = content.length;
  let i = 0;
  while (content.slice(i, i + nl) !== edit.old) i += 1;
  return ok(content.slice(0, i) + edit.new + content.slice(i + nl, hl));
}

export function isUnder(root: string, p: string): boolean {
  const normalizedRoot =
    root.length > 1 && root.endsWith("/") ? root.slice(0, -1) : root;
  return p === normalizedRoot || p.startsWith(`${normalizedRoot}/`);
}

function replaceAssoc(
  updates: Array<[string, string]>,
  key: string,
  value: string,
): Array<[string, string]> {
  const idx = updates.findIndex(([k]) => k === key);
  if (idx >= 0) {
    const next = [...updates];
    next[idx] = [key, value];
    return next;
  }
  return [...updates, [key, value]];
}

export function plan(options: {
  read: (file: string) => Result<string, string>;
  edits: Edit[];
}): Result<Array<[string, string]>, string> {
  const staged = (
    updates: Array<[string, string]>,
    file: string,
  ): Result<string, string> => {
    const hit = updates.find(([k]) => k === file);
    if (hit) return ok(hit[1]);
    return options.read(file);
  };

  let updates: Array<[string, string]> = [];
  for (const edit of options.edits) {
    const content = staged(updates, edit.file);
    if (!content.ok) return content;
    const applied = applyOne({ content: content.value, edit });
    if (!applied.ok) return applied;
    updates = replaceAssoc(updates, edit.file, applied.value);
  }
  return ok(updates);
}

function parseStringField(
  obj: Record<string, unknown>,
  field: string,
): Result<string, string> {
  const value = obj[field];
  if (value == null) {
    return err(`edit is missing required string field "${field}"`);
  }
  if (typeof value !== "string") {
    return err(`edit field "${field}" must be a string`);
  }
  return ok(value);
}

function parseEdit(item: unknown): Result<Edit, string> {
  if (typeof item !== "object" || item == null) {
    return err("structured_edit: edit must be an object");
  }
  const obj = item as Record<string, unknown>;
  const file = parseStringField(obj, "file");
  if (!file.ok) return err(`structured_edit: ${file.error}`);
  const oldPart = parseStringField(obj, "old");
  if (!oldPart.ok) return err(`structured_edit: ${oldPart.error}`);
  const newPart = parseStringField(obj, "new");
  if (!newPart.ok) return err(`structured_edit: ${newPart.error}`);
  return ok({ file: file.value, old: oldPart.value, new: newPart.value });
}

export function editsOfJson(input: unknown): Result<Edit[], string> {
  if (typeof input !== "object" || input == null) {
    return err("structured_edit: missing required field `edits`");
  }
  const editsField = (input as Record<string, unknown>).edits;
  if (editsField == null) {
    return err("structured_edit: missing required field `edits`");
  }
  if (!Array.isArray(editsField)) {
    return err("structured_edit: `edits` must be an array");
  }
  if (editsField.length === 0) {
    return err(
      "structured_edit: `edits` must be a non-empty array (nothing to change is not a success)",
    );
  }
  const edits: Edit[] = [];
  for (const item of editsField) {
    const parsed = parseEdit(item);
    if (!parsed.ok) return parsed;
    edits.push(parsed.value);
  }
  return ok(edits);
}

function invalidPath(file: string): boolean {
  if (file === "" || path.isAbsolute(file)) return true;
  return file.split("/").some(
    (part) => part === "" || part === "." || part === "..",
  );
}

function realInSandbox(
  sandbox: string,
  file: string,
): Result<string, string> {
  if (invalidPath(file)) {
    return err(
      `invalid_path: ${file} is not a clean repo-relative file path`,
    );
  }
  let root: string;
  try {
    root = fs.realpathSync(sandbox);
  } catch (e) {
    return err(
      `sandbox_error: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
  let real: string;
  try {
    real = fs.realpathSync(path.join(sandbox, file));
  } catch (e) {
    return err(
      `path_error: could not resolve ${file} in the sandbox: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
  if (!isUnder(root, real)) {
    return err(`invalid_path: ${file} resolves outside the sandbox`);
  }
  return ok(real);
}

function readFileInSandbox(
  sandbox: string,
  file: string,
): Result<string, string> {
  const resolved = realInSandbox(sandbox, file);
  if (!resolved.ok) return resolved;
  try {
    return ok(fs.readFileSync(resolved.value, "utf8"));
  } catch (e) {
    return err(
      `read_error: could not read ${file} in the sandbox: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
}

function writeUpdates(
  sandbox: string,
  updates: Array<[string, string]>,
): Result<void, string> {
  for (const [file, content] of updates) {
    const resolved = realInSandbox(sandbox, file);
    if (!resolved.ok) return resolved;
    try {
      fs.mkdirSync(path.dirname(resolved.value), { recursive: true });
      fs.writeFileSync(resolved.value, content, "utf8");
    } catch (e) {
      return err(
        `write_error: ${file}: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }
  return ok(undefined);
}

export async function run(options: {
  baseRoot: string;
  edits: Edit[];
  profile: CheckPatchProfile;
}): Promise<CheckPatchResult> {
  return inWorktree({
    baseRoot: options.baseRoot,
    profile: options.profile,
    mutate: ({ sandbox }) => {
      const planned = plan({
        read: (file) => readFileInSandbox(sandbox, file),
        edits: options.edits,
      });
      if (!planned.ok) {
        return mutationFailed({
          stage: "structured_edit",
          error: planned.error,
        });
      }
      const written = writeUpdates(sandbox, planned.value);
      if (!written.ok) {
        return mutationFailed({
          stage: "structured_edit",
          error: written.error,
        });
      }
      return mutationOk([["structured_edit", true]]);
    },
  });
}

const toolParams = z
  .object({
    edits: z
      .array(
        z.object({
          file: z.string(),
          old: z.string(),
          new: z.string(),
        }),
      )
      .min(1),
    profile: z.enum(["runtest", "build"]).optional(),
  })
  .strict();

export function structuredEditTool(options: { baseRoot: string }): AgentTool {
  const { baseRoot } = options;
  return defineTool({
    name: "structured_edit",
    description:
      "Change code by intent: give one or more {file, old, new} edits and the harness applies them in a clean throwaway worktree and runs dune runtest by default. Each `old` must be a verbatim snippet that occurs EXACTLY ONCE in its file. All edits apply atomically. Returns structured truth. Truth only; it does NOT modify the real repository.",
    readOnly: true,
    parameters: toolParams,
    invoke: async (args) => {
      const profile: CheckPatchProfile = args.profile ?? "runtest";
      const result = await run({ baseRoot, edits: args.edits, profile });
      return ok(JSON.stringify(resultToJson(result)));
    },
  });
}

export function parseStructuredEditProfile(
  input: unknown,
): Result<CheckPatchProfile, string> {
  if (typeof input !== "object" || input == null) return ok("runtest");
  const profile = (input as Record<string, unknown>).profile;
  if (profile == null) return ok("runtest");
  if (typeof profile !== "string") {
    return err(
      'structured_edit: `profile` must be a string ("runtest" or "build")',
    );
  }
  const parsed = profileOfString(profile);
  if (parsed == null) {
    return err(
      `structured_edit: \`profile\` must be "runtest" or "build", got ${JSON.stringify(profile)}`,
    );
  }
  return ok(parsed);
}
