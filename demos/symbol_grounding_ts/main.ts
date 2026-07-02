#!/usr/bin/env bun
/**
 * symbol_grounding_ts — port of demos/symbol_grounding/main.ml (offline)
 *
 *   bun demos/symbol_grounding_ts/main.ts [chapter.md] [trace.jsonl]
 *
 * Defaults to the warn-path fixture under demos/symbol_grounding/fixtures/.
 * Exit 1 if any symbol fails.
 * Output: demos/symbol_grounding/report_<base>.json, receipt_<base>.md
 */

import fs from "node:fs";
import { basename, join } from "node:path";

const defaultChapter = "demos/symbol_grounding/fixtures/warn_chapter.md";
const defaultTrace = "demos/symbol_grounding/fixtures/warn_trace.jsonl";
const libSourceDir = "packages/agent-core/src";

const stdlibRoots = new Set([
  "Array", "List", "String", "Bytes", "Char", "Printf", "Format", "Scanf",
  "Buffer", "Option", "Result", "Hashtbl", "Map", "Set", "Seq", "Sys",
  "Filename", "Fun", "Float", "Int", "Int32", "Int64", "Bool", "Stdlib",
  "Lazy", "Queue", "Stack", "Either", "Unix", "Mutex", "Atomic", "In_channel",
  "Out_channel",
]);

const symbolRe = /[A-Z][A-Za-z0-9_]*(?:\.[A-Za-z0-9_]+)+/g;

type MatchKind = "full_path" | "final_identifier" | "none" | "stdlib";

type SymbolResult = {
  symbol: string;
  verdict: "pass" | "warn" | "fail" | "skipped";
  matchKind: MatchKind;
  inRead: boolean;
  inLib: boolean;
};

function readFile(path: string): string {
  return fs.readFileSync(path, "utf8");
}

function dedupe<T>(items: T[]): T[] {
  return [...new Set(items)];
}

function readFilesOfTrace(tracePath: string): string[] {
  const paths: string[] = [];
  for (const line of readFile(tracePath).split("\n")) {
    if (line.trim() === "") continue;
    let j: Record<string, unknown>;
    try {
      j = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (j.event !== "tool_call" || (j.name !== "read_file" && j.name !== "read_file_slice")) {
      continue;
    }
    const argsRaw = j.arguments;
    if (typeof argsRaw !== "string") continue;
    let args: Record<string, unknown>;
    try {
      args = JSON.parse(argsRaw) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (typeof args.path === "string") paths.push(args.path);
  }
  return dedupe(paths);
}

function symbolsOfChapter(text: string): string[] {
  const matches = text.match(symbolRe) ?? [];
  return dedupe(matches);
}

function finalId(sym: string): string {
  const i = sym.lastIndexOf(".");
  return i >= 0 ? sym.slice(i + 1) : sym;
}

function substrPresent(needle: string, hay: string): boolean {
  return hay.includes(needle);
}

function wordPresent(w: string, hay: string): boolean {
  const re = new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`);
  return re.test(hay);
}

function matchKind(sym: string, blob: string): "full" | "final" | "none" {
  if (substrPresent(sym, blob)) return "full";
  const id = finalId(sym);
  if (id.length >= 3 && wordPresent(id, blob)) return "final";
  return "none";
}

function mkStr(m: "full" | "final" | "none"): MatchKind {
  if (m === "full") return "full_path";
  if (m === "final") return "final_identifier";
  return "none";
}

function rootModule(sym: string): string {
  const i = sym.indexOf(".");
  return i >= 0 ? sym.slice(0, i) : sym;
}

function libFiles(): string[] {
  return fs
    .readdirSync(libSourceDir)
    .filter((f) => f.endsWith(".ts"))
    .map((f) => join(libSourceDir, f))
    .sort();
}

function blobOf(paths: string[]): string {
  return paths
    .map((p) => {
      try {
        return readFile(p);
      } catch {
        return null;
      }
    })
    .filter((s): s is string => s != null)
    .join("\n");
}

function classify(sym: string, readBlob: string, libBlob: string): SymbolResult {
  if (stdlibRoots.has(rootModule(sym))) {
    return {
      symbol: sym,
      verdict: "skipped",
      matchKind: "stdlib",
      inRead: false,
      inLib: false,
    };
  }

  const readM = matchKind(sym, readBlob);
  const libM = matchKind(sym, libBlob);

  if (readM === "full" || readM === "final") {
    return {
      symbol: sym,
      verdict: "pass",
      matchKind: mkStr(readM),
      inRead: true,
      inLib: true,
    };
  }

  if (libM === "full" || libM === "final") {
    return {
      symbol: sym,
      verdict: "warn",
      matchKind: mkStr(libM),
      inRead: false,
      inLib: true,
    };
  }

  return {
    symbol: sym,
    verdict: "fail",
    matchKind: "none",
    inRead: false,
    inLib: false,
  };
}

function count(results: SymbolResult[], verdict: string): number {
  return results.filter((r) => r.verdict === verdict).length;
}

const chapter = process.argv[2] ?? defaultChapter;
const trace = process.argv[3] ?? defaultTrace;
const base = basename(chapter).replace(/\.[^.]+$/, "");
const reportPath = `demos/symbol_grounding/report_${base}.json`;
const receiptPath = `demos/symbol_grounding/receipt_${base}.md`;

const readFiles = readFilesOfTrace(trace);
const readBlob = blobOf(readFiles);
const libBlob = blobOf(libFiles());
const symbols = symbolsOfChapter(readFile(chapter));
const results = symbols.map((sym) => classify(sym, readBlob, libBlob));

const pass = count(results, "pass");
const warn = count(results, "warn");
const fail = count(results, "fail");
const skipped = count(results, "skipped");

const report = {
  chapter,
  trace,
  read_files: readFiles,
  symbols: results.map((r) => ({
    symbol: r.symbol,
    verdict: r.verdict,
    match_kind: r.matchKind,
    in_read_files: r.inRead,
    in_lib_source: r.inLib,
  })),
  summary: { pass, warn, fail, skipped },
};

fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);

const receiptLines = [
  "# Symbol grounding receipt",
  "",
  `- chapter: \`${chapter}\``,
  `- trace: \`${trace}\``,
  `- read files: ${readFiles.map((p) => `\`${p}\``).join(", ")}`,
  `- symbols checked: ${results.length} (pass ${pass} / warn ${warn} / fail ${fail} / skipped ${skipped})`,
  "",
];

const flagged = results.filter((r) => r.verdict === "warn" || r.verdict === "fail");
if (flagged.length > 0) {
  receiptLines.push("## flagged (warn/fail)", "");
  for (const r of flagged) {
    receiptLines.push(`- **${r.verdict}** \`${r.symbol}\` (match: ${r.matchKind})`);
  }
}

const skippedSyms = results.filter((r) => r.verdict === "skipped");
if (skippedSyms.length > 0) {
  receiptLines.push("", "## skipped (stdlib — not adjudicated)", "");
  for (const r of skippedSyms) {
    receiptLines.push(`- \`${r.symbol}\``);
  }
}

const weak = results.filter(
  (r) => r.verdict === "pass" && r.matchKind === "final_identifier",
);
if (weak.length > 0) {
  receiptLines.push(
    "",
    "## weak passes (final_identifier only — module attribution NOT verified)",
    "",
  );
  for (const r of weak) {
    receiptLines.push(`- \`${r.symbol}\` (matched \`${finalId(r.symbol)}\`)`);
  }
}

fs.writeFileSync(receiptPath, `${receiptLines.join("\n")}\n`);

for (const r of results) {
  console.log(`${r.verdict.padEnd(5)} ${r.matchKind.padEnd(12)} ${r.symbol}`);
}
console.log(`\n[summary] pass=${pass} warn=${warn} fail=${fail} skipped=${skipped}`);
console.log(`[report]  ${reportPath}`);
console.log(`[receipt] ${receiptPath}`);

if (fail > 0) process.exit(1);
