import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { ok, err, type Result } from "./result";
import { defineTool, type AgentTool } from "./tool";

export const maxListEntries = 200;
export const maxReadFileChars = 64_000;
export const maxSliceLines = 150;
export const maxSearchMatches = 50;

const byteEncoder = new TextEncoder();

function byteLen(s: string): number {
  return byteEncoder.encode(s).length;
}

function hasParentComponent(relPath: string): boolean {
  return relPath.split("/").some((part) => part === "..");
}

function deniedComponent(name: string): boolean {
  return (
    name === ".git" ||
    name === "_build" ||
    name === ".env" ||
    (name.startsWith(".env.") && name !== ".env.example")
  );
}

function pathIsDenied(relPath: string): boolean {
  return relPath.split("/").some(deniedComponent);
}

function underRoot(rootReal: string, real: string): boolean {
  return (
    real === rootReal ||
    real.startsWith(rootReal + path.sep)
  );
}

function relativeFromRoot(rootReal: string, real: string): string {
  if (real === rootReal) return ".";
  const prefix = rootReal + path.sep;
  return real.slice(prefix.length);
}

export function resolve(options: {
  root: string;
  path: string;
}): Result<string, string> {
  const { root, path: relPath } = options;
  if (path.isAbsolute(relPath)) {
    return err("absolute paths are not allowed");
  }
  if (hasParentComponent(relPath)) {
    return err("'..' is not allowed in a path");
  }
  if (pathIsDenied(relPath)) {
    return err("access to this path is not allowed");
  }

  const candidate = path.join(root, relPath);
  let real: string;
  try {
    real = fs.realpathSync(candidate);
  } catch {
    return err(`no such path: ${relPath}`);
  }

  let rootReal: string;
  try {
    rootReal = fs.realpathSync(root);
  } catch {
    return err("invalid repository root");
  }

  if (!underRoot(rootReal, real)) {
    return err("path escapes the repository root");
  }

  const rel = relativeFromRoot(rootReal, real);
  if (pathIsDenied(rel)) {
    return err("access to this path is not allowed");
  }
  return ok(real);
}

function resolveForWrite(options: {
  root: string;
  path: string;
}): Result<string, string> {
  const { root, path: relPath } = options;
  if (path.isAbsolute(relPath)) {
    return err("absolute paths are not allowed");
  }
  if (hasParentComponent(relPath)) {
    return err("'..' is not allowed in a path");
  }
  if (pathIsDenied(relPath)) {
    return err("access to this path is not allowed");
  }

  let rootReal: string;
  try {
    rootReal = fs.realpathSync(root);
  } catch {
    rootReal = root;
  }

  const full = path.join(root, relPath);
  if (fs.existsSync(full)) {
    return resolve({ root, path: relPath });
  }

  const parent = path.join(root, path.dirname(relPath));
  const checkExistingParent = (dir: string): Result<void, string> => {
    if (fs.existsSync(dir)) {
      try {
        const real = fs.realpathSync(dir);
        if (!underRoot(rootReal, real)) {
          return err("path escapes the repository root");
        }
        return ok(undefined);
      } catch {
        return err("invalid parent directory");
      }
    }
    const parentDir = path.dirname(dir);
    if (parentDir === dir) return ok(undefined);
    return checkExistingParent(parentDir);
  };

  const parentCheck = checkExistingParent(parent);
  if (!parentCheck.ok) return parentCheck;
  return ok(full);
}

function readLines(filePath: string): string[] {
  const content = fs.readFileSync(filePath, "utf8");
  if (content.length === 0) return [];
  const lines = content.split("\n");
  if (lines[lines.length - 1] === "" && content.endsWith("\n")) {
    lines.pop();
  }
  return lines;
}

function isDir(filePath: string): boolean {
  try {
    return fs.statSync(filePath).isDirectory();
  } catch {
    return false;
  }
}

function take<T>(n: number, items: T[]): T[] {
  if (n <= 0) return [];
  return items.slice(0, n);
}

function parseRange(s: string): { start: number; stop: number } | null {
  const m = s.match(/^\s*(\d+)\s*-\s*(\d+)\s*$/);
  if (!m) return null;
  const start = Number(m[1]);
  const stop = Number(m[2]);
  if (start < 1 || stop < start) return null;
  return { start, stop };
}

function renderRead(options: {
  toolName: string;
  relPath: string;
  lines: string[];
  start: number;
  requested: number;
  maxLines: number;
}): string {
  const { toolName, relPath, lines, maxLines } = options;
  const total = lines.length;
  const start = Math.max(1, options.start);
  const want = Math.min(Math.max(0, options.requested), Math.max(0, maxLines));

  const candidate = lines.filter((_, i) => {
    const ln = i + 1;
    return ln >= start && ln < start + want;
  });

  const keepWithinCharBudget = (slice: string[]): string[] => {
    const acc: string[] = [];
    let chars = 0;
    for (const line of slice) {
      const charsNext = chars + byteLen(line) + 1;
      if (acc.length > 0 && charsNext > maxReadFileChars) break;
      acc.push(line);
      chars = charsNext;
    }
    return acc;
  };

  const slice = keepWithinCharBudget(candidate);
  if (slice.length === 0) {
    return `${toolName}: ${relPath} — start_line ${start} is past the end (${total} lines total).`;
  }

  const got = slice.length;
  const last = start + got - 1;
  const chars = slice.reduce((a, l) => a + byteLen(l) + 1, 0);
  const complete = start === 1 && last >= total;

  let header = `${toolName}: ${relPath} lines ${start}-${last} of ${total}; file_complete=${complete}; chars=${chars}`;
  if (complete) {
    header += ".";
  } else {
    const ranges: [number, number][] = [];
    if (start > 1) ranges.push([1, start - 1]);
    if (last < total) ranges.push([last + 1, total]);
    const renderRange = ([lo, hi]: [number, number]) =>
      lo === hi ? String(lo) : `${lo}-${hi}`;
    const missing =
      ranges.length === 0
        ? "none"
        : ranges.length === 1
          ? renderRange(ranges[0]!)
          : `${renderRange(ranges[0]!)} and ${renderRange(ranges[1]!)}`;
    const nextStart = ranges[0]?.[0] ?? total + 1;
    header += `; missing ${missing}; next_start_line=${nextStart} (read_file range or search_text).`;
  }

  const numbered = slice.map(
    (line, i) => `${String(start + i).padStart(6, " ")}| ${line}`,
  );
  return [header, ...numbered].join("\n");
}

function guard(
  fn: (args: unknown) => Result<string, string>,
): (args: unknown) => Result<string, string> {
  return (args) => {
    try {
      return fn(args);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      return err(message);
    }
  };
}

function listFilesImpl(root: string, args: { dir?: string }): Result<string, string> {
  const dir = args.dir ?? ".";
  const resolved = resolve({ root, path: dir });
  if (!resolved.ok) return resolved;
  const real = resolved.value;
  if (!isDir(real)) {
    return err(`${dir} is not a directory`);
  }

  const entries = fs
    .readdirSync(real)
    .sort()
    .filter((name) => !deniedComponent(name));
  const total = entries.length;
  const shown = Math.min(total, maxListEntries);
  const truncated = total > maxListEntries;
  const render = (name: string) => {
    const p = path.join(real, name);
    if (isDir(p)) return `  dir   ${name}/`;
    let size = 0;
    try {
      size = fs.statSync(p).size;
    } catch {
      size = 0;
    }
    return `  file  ${name} (${size} bytes)`;
  };
  const header = `list_files: ${dir} — ${shown} of ${total} entries; truncated=${truncated}.`;
  return ok([header, ...take(shown, entries).map(render)].join("\n"));
}

function readFileImpl(
  root: string,
  args: { path: string; head?: number; tail?: number; range?: string },
): Result<string, string> {
  const relPath = args.path;
  const resolved = resolve({ root, path: relPath });
  if (!resolved.ok) return resolved;
  const real = resolved.value;
  if (isDir(real)) return err(`${relPath} is a directory`);

  const lines = readLines(real);
  const total = lines.length;
  const read = (start: number, requested: number) =>
    ok(
      renderRead({
        toolName: "read_file",
        relPath,
        lines,
        start,
        requested,
        maxLines: total,
      }),
    );

  if (args.range != null) {
    const parsed = parseRange(args.range);
    if (parsed == null) {
      return err('range must look like "A-B" with 1-based line numbers');
    }
    return read(parsed.start, parsed.stop - parsed.start + 1);
  }
  if (args.head != null) {
    return read(1, args.head);
  }
  if (args.tail != null) {
    const count = Math.max(0, args.tail);
    return read(Math.max(1, total - count + 1), count);
  }
  return read(1, total);
}

function readFileSliceImpl(
  root: string,
  args: { path: string; start_line: number; line_count: number },
): Result<string, string> {
  const relPath = args.path;
  const resolved = resolve({ root, path: relPath });
  if (!resolved.ok) return resolved;
  const real = resolved.value;
  if (isDir(real)) return err(`${relPath} is a directory`);

  const lines = readLines(real);
  return ok(
    renderRead({
      toolName: "read_file_slice",
      relPath,
      lines,
      start: args.start_line,
      requested: args.line_count,
      maxLines: maxSliceLines,
    }),
  );
}

function walk(dir: string): string[] {
  let names: string[];
  try {
    names = fs.readdirSync(dir).sort();
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const name of names) {
    if (deniedComponent(name)) continue;
    const p = path.join(dir, name);
    let st: fs.Stats;
    try {
      st = fs.lstatSync(p);
    } catch {
      continue;
    }
    if (st.isDirectory()) {
      out.push(...walk(p));
    } else if (st.isFile()) {
      out.push(p);
    }
  }
  return out;
}

function isTextFile(filePath: string): boolean {
  try {
    const fd = fs.openSync(filePath, "r");
    try {
      const buf = Buffer.alloc(8192);
      const n = fs.readSync(fd, buf, 0, 8192, 0);
      return !buf.subarray(0, n).includes(0);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return false;
  }
}

function substring(needle: string, haystack: string): boolean {
  if (needle.length === 0) return true;
  for (let i = 0; i + needle.length <= haystack.length; i++) {
    if (haystack.slice(i, i + needle.length) === needle) return true;
  }
  return false;
}

function searchTextImpl(
  root: string,
  args: { query: string; dir?: string },
): Result<string, string> {
  const query = args.query;
  const dir = args.dir ?? ".";
  if (query.length === 0) return err("query must not be empty");

  const resolved = resolve({ root, path: dir });
  if (!resolved.ok) return resolved;
  const real = resolved.value;

  let rootReal: string;
  try {
    rootReal = fs.realpathSync(root);
  } catch {
    rootReal = root;
  }

  const rel = (absPath: string) => {
    const prefix = rootReal + path.sep;
    if (absPath.startsWith(prefix)) {
      return absPath.slice(prefix.length);
    }
    return absPath;
  };

  const files = isDir(real) ? walk(real) : [real];
  const allMatches: string[] = [];
  for (const filePath of files) {
    if (!isTextFile(filePath)) continue;
    let lines: string[];
    try {
      lines = readLines(filePath);
    } catch {
      lines = [];
    }
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      if (substring(query, line)) {
        allMatches.push(`${rel(filePath)}:${i + 1}: ${line.trim()}`);
      }
    }
  }

  const total = allMatches.length;
  const shown = Math.min(total, maxSearchMatches);
  const truncated = total > maxSearchMatches;
  const header = `search_text: showing ${shown} of ${total} matches for ${JSON.stringify(query)}; truncated=${truncated}${truncated ? "; narrow your query." : "."}`;
  return ok([header, ...take(shown, allMatches)].join("\n"));
}

function writeFileImpl(
  root: string,
  args: { path: string; content: string },
): Result<string, string> {
  const relPath = args.path;
  const resolved = resolveForWrite({ root, path: relPath });
  if (!resolved.ok) return resolved;
  const full = resolved.value;
  const existed = fs.existsSync(full);
  let oldSize: number | null = null;
  if (existed) {
    try {
      oldSize = fs.statSync(full).size;
    } catch {
      oldSize = null;
    }
  }
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, args.content, "utf8");
  const action = existed ? "overwrote" : "created";
  return ok(
    `write_file: ${action} ${relPath}; old_size=${oldSize == null ? "n/a" : String(oldSize)}; new_size=${byteLen(args.content)}. Use read_file to verify if needed.`,
  );
}

const optionalDir = z.object({ dir: z.string().optional() }).strict();
const readFileParams = z
  .object({
    path: z.string(),
    head: z.number().int().optional(),
    tail: z.number().int().optional(),
    range: z.string().optional(),
  })
  .strict();
const readFileSliceParams = z
  .object({
    path: z.string(),
    start_line: z.number().int(),
    line_count: z.number().int(),
  })
  .strict();
const searchTextParams = z
  .object({
    query: z.string(),
    dir: z.string().optional(),
  })
  .strict();
const writeFileParams = z
  .object({
    path: z.string(),
    content: z.string(),
  })
  .strict();

export function listFiles(options: { root: string }): AgentTool {
  const { root } = options;
  return defineTool({
    name: "list_files",
    description:
      "List the entries of a directory (non-recursive), within the repo.",
    readOnly: true,
    parallelSafe: true,
    parameters: optionalDir,
    invoke: guard((args) => listFilesImpl(root, args as { dir?: string })),
  });
}

export function readFile(options: { root: string }): AgentTool {
  const { root } = options;
  return defineTool({
    name: "read_file",
    description:
      "Read a file within the repo. With only a path it returns the whole file when it fits the size budget (first result line says file_complete=true); a larger file comes back as the first chunk with file_complete=false and next_start_line. Use range \"A-B\", head, or tail to scope explicitly.",
    readOnly: true,
    parallelSafe: true,
    parameters: readFileParams,
    invoke: guard((args) =>
      readFileImpl(root, args as {
        path: string;
        head?: number;
        tail?: number;
        range?: string;
      }),
    ),
  });
}

export function readFileSlice(options: { root: string }): AgentTool {
  const { root } = options;
  return defineTool({
    name: "read_file_slice",
    description:
      "Read a line range of a file (the large-file pager). The first result line says file_complete and, when partial, the next_start_line to continue from.",
    readOnly: true,
    parallelSafe: true,
    parameters: readFileSliceParams,
    invoke: guard((args) =>
      readFileSliceImpl(
        root,
        args as { path: string; start_line: number; line_count: number },
      ),
    ),
  });
}

export function searchText(options: { root: string }): AgentTool {
  const { root } = options;
  return defineTool({
    name: "search_text",
    description:
      "Search source files for a substring; returns capped file:line matches.",
    readOnly: true,
    parallelSafe: true,
    parameters: searchTextParams,
    invoke: guard((args) =>
      searchTextImpl(root, args as { query: string; dir?: string }),
    ),
  });
}

export function writeFile(options: { root: string }): AgentTool {
  const { root } = options;
  return defineTool({
    name: "write_file",
    description:
      "Create or overwrite a file within the repo. Parent directories are created as needed.",
    parameters: writeFileParams,
    invoke: guard((args) =>
      writeFileImpl(root, args as { path: string; content: string }),
    ),
  });
}

export function all(options: {
  root: string;
  allowWriting?: boolean;
}): AgentTool[] {
  const { root, allowWriting = false } = options;
  const readTools = [
    listFiles({ root }),
    readFile({ root }),
    readFileSlice({ root }),
    searchText({ root }),
  ];
  return allowWriting ? [...readTools, writeFile({ root })] : readTools;
}

/** Invoke a repo tool directly in tests (bypasses JSON wire format). */
export async function invokeTool(
  tool: AgentTool,
  args: Record<string, unknown>,
): Promise<Result<string, string>> {
  const parsed = tool.parse(args);
  if (!parsed.ok) return parsed;
  try {
    return await tool.invoke(parsed.value);
  } catch (e) {
    return err(e instanceof Error ? e.message : String(e));
  }
}
