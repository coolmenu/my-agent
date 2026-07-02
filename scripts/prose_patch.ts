#!/usr/bin/env bun
// prose_patch.ts — deterministic input-prep + apply guard for edit_mode (文章版 code edit).
//
// The "local editor" safety must NOT rest on manual discipline:
//   assemble  exactly one paragraph matches --anchor; wrap it in 〖TARGET〗…〖/TARGET〗 (1 pair).
//   apply     [P1] output starting with NEED_EXPAND: -> no-op + report, never written.
//             else exact single-occurrence replace, then verify ONLY that one span changed.
//
//   bun scripts/prose_patch.ts assemble --article F --anchor S --out F [--meta F]
//   bun scripts/prose_patch.ts apply    --request F --patch F --article F [--out F]
import { readFileSync, writeFileSync } from "node:fs";

const OPEN = "〖TARGET〗";
const CLOSE = "〖/TARGET〗";

const die = (m: string): never => { console.error(`[prose_patch] ERROR: ${m}`); process.exit(2); };
const argv = process.argv.slice(2);
const opt = (name: string): string | undefined => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : undefined;
};
const need = (name: string): string => opt(name) ?? die(`--${name} required`);
const count = (hay: string, needle: string): number => (needle === "" ? 0 : hay.split(needle).length - 1);

function assemble() {
  const text = readFileSync(need("article"), "utf8");
  const anchor = need("anchor");
  const occ = count(text, anchor);
  if (occ !== 1) die(`anchor matches ${occ} place(s); need exactly 1 (anchor: ${JSON.stringify(anchor)})`);
  const ai = text.indexOf(anchor);
  const before = text.lastIndexOf("\n\n", ai);
  const start = before < 0 ? 0 : before + 2;
  const after = text.indexOf("\n\n", ai);
  const end = after < 0 ? text.length : after;
  const para = text.slice(start, end);
  if (para.trim() === "") die("target paragraph is empty");
  const wrapped = `${OPEN}\n${para}\n${CLOSE}`;
  const out = text.slice(0, start) + wrapped + text.slice(end);
  const metaPath = opt("meta");
  const meta = metaPath ? readFileSync(metaPath, "utf8").trimEnd() + "\n\n" : "";
  const req = `${meta}## ARTICLE（只读；唯一可改的是被标记的那一段）\n\n${out}`;
  // validate markers on the FINAL request (after --meta), not just the wrapped article:
  // a --meta that contains literal 〖TARGET〗 markers would otherwise smuggle in extra pairs,
  // and apply() uses the first pair it finds.
  if (count(req, OPEN) !== 1 || count(req, CLOSE) !== 1)
    die("final request must contain exactly 1 〖TARGET〗…〖/TARGET〗 pair (does --meta include literal markers?)");
  writeFileSync(need("out"), req);
  console.log(`[prose_patch] assembled ${need("out")} — 1 target pair, target paragraph ${para.length} chars`);
}

// pull a section's body out of the request markdown (## NAME … up to the next ## heading)
function extractSection(req: string, name: string): string {
  const h = `## ${name}`;
  const i = req.indexOf(h);
  if (i < 0) return "";
  const next = req.indexOf("\n## ", i + h.length);
  return req.slice(i + h.length, next < 0 ? undefined : next).trim();
}

function apply() {
  const patchPath = need("patch"), reqPath = need("request"), articlePath = need("article");
  const receiptPath = opt("receipt");
  const replacement = readFileSync(patchPath, "utf8").trim();
  const req = readFileSync(reqPath, "utf8");

  // [P2/P3] validate the request FIRST — exactly one marker pair — so apply can be handed a stale /
  // hand-written request, and any receipt (even a need_expand one) only ever describes a valid request.
  if (count(req, OPEN) !== 1 || count(req, CLOSE) !== 1)
    die("request must contain exactly 1 〖TARGET〗…〖/TARGET〗 pair (stale or hand-written request?)");
  const o = req.indexOf(OPEN), c = req.indexOf(CLOSE);
  if (c < o) die("malformed marker pair (〖/TARGET〗 before 〖TARGET〗)");
  const old = req.slice(o + OPEN.length, c).trim();
  if (old === "") die("target (old_string) is empty");
  const preview = old.slice(0, 40) + (old.length > 40 ? "…" : ""); // span preview, NOT the original --anchor

  // dumb, auditable post-apply record: local edit facts + a pointer to the gate (the authority for
  // antithesis / named-HN — never recomputed here). Emitted only for a valid request.
  const receipt = (status: string, extra: object) => {
    if (!receiptPath) return;
    const r = {
      article: articlePath, request: reqPath, patch: patchPath, output: null,
      target_preview: preview, intent: extractSection(req, "INTENT"), constraints: extractSection(req, "CONSTRAINTS"),
      len_before: null, len_after: null, delta_pct: null, need_expand: status === "need_expand",
      apply_status: status, gate: { verdict: "not_run", report_path: null },
      human_spot_check: { status: "pending", note: "" }, ...extra,
    };
    writeFileSync(receiptPath, JSON.stringify(r, null, 2) + "\n");
    console.log(`[prose_patch] receipt -> ${receiptPath}`);
  };

  // [P1] NEED_EXPAND is an apply-layer no-op — it must never be written back as prose.
  if (replacement.startsWith("NEED_EXPAND:")) {
    const reason = replacement.slice("NEED_EXPAND:".length).trim();
    console.log(`[prose_patch] NEED_EXPAND — no-op, nothing written. reason: ${reason}`);
    receipt("need_expand", { need_expand_reason: reason });
    process.exit(3);
  }

  const article = readFileSync(articlePath, "utf8");
  const occ = count(article, old);
  if (occ !== 1) die(`target appears ${occ} time(s) in article; need exactly 1 for a safe replace`);
  const idx = article.indexOf(old);
  const out = article.slice(0, idx) + replacement + article.slice(idx + old.length);
  if (article.slice(0, idx) !== out.slice(0, idx) ||
      article.slice(idx + old.length) !== out.slice(idx + replacement.length))
    die("post-replace check failed: more than the target span changed");
  const dest = opt("out") ?? articlePath;
  writeFileSync(dest, out);
  const delta = Math.round(((replacement.length - old.length) / old.length) * 100);
  console.log(`[prose_patch] applied -> ${dest} | target ${old.length} -> ${replacement.length} chars (${delta >= 0 ? "+" : ""}${delta}%), single span verified`);
  receipt("applied", { output: dest, len_before: old.length, len_after: replacement.length, delta_pct: delta });
}

const cmd = argv[0];
if (cmd === "assemble") assemble();
else if (cmd === "apply") apply();
else die("usage: prose_patch (assemble --article F --anchor S --out F [--meta F]) | (apply --request F --patch F --article F [--out F])");
