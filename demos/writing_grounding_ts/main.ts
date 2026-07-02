#!/usr/bin/env bun
/**
 * writing_grounding_ts — port of demos/writing_grounding/grounding_check.ml
 *
 *   bun demos/writing_grounding_ts/main.ts [draft] [flash|pro] [dry]
 *
 * Env (live run): DEEPSEEK_API_KEY
 * Output: demos/writing_grounding/output/writing_grounding.json
 */

import fs from "node:fs";
import { join } from "node:path";
import {
  all,
  createOpenAIChatClient,
  deepseekProfile,
  grounding,
  runLoop,
  selectModel,
  system,
  user,
  withTrace,
} from "@my-agent/core";

const corpusDir = "demos/writing_grounding/sample_corpus";
const defaultDraft = "demos/writing_grounding/sample_draft.md";
const outputDir = "demos/writing_grounding/output";

function extractJson(s: string): string | null {
  const i = s.indexOf("{");
  const j = s.lastIndexOf("}");
  if (i < 0 || j <= i) return null;
  return s.slice(i, j + 1);
}

function corpusPath(f: string): string {
  return join(corpusDir, f.split("/").pop() ?? f);
}

const systemPrompt =
  "You are an evidence-checker for personal writing. Given a draft and a personal \
markdown corpus (notes), extract the draft's checkable claims, search the \
corpus for evidence, and judge each claim. You do NOT edit the draft or the \
notes. For each claim give: a type (personal_fact / preference / project_fact \
/ source_attribution / interpretation / generalization), a verdict (supported \
/ contradicted / unsupported / needs_review / subjective_ok), evidence (corpus \
file + heading + a VERBATIM quote) for supported/contradicted, and a one-line \
reason. Honesty rules for personal writing: a claim written as fact with no \
note to back it is 'unsupported' (say why it shouldn't be stated as fact); a \
value judgment or opinion is 'subjective_ok', NOT a factual error — do not \
flag opinions as errors. Quotes must be copied verbatim from the corpus. \
Output strict JSON and nothing else.";

function task(draft: string): string {
  return [
    "核查一篇草稿的说法能否追到资料库。",
    `请先用工具读草稿 ${draft},再用 list_files / read_file / search_text 读资料库目录 ${corpusDir}(里面是 Markdown 笔记)。`,
    "",
    "然后从草稿里抽取 ≥10 条**可核查的说法**,逐条:",
    "  - 在资料库里搜证据;",
    "  - 判 type 和 verdict;",
    "  - supported / contradicted 必须给 evidence: {file, heading, quote},quote 必须是资料库原文**逐字摘录**;",
    "  - unsupported(草稿当事实写、但资料库无支撑)要在 reason 说明「为什么不该当事实写」;",
    "  - 主观观点 / 价值判断标 subjective_ok,别误判成事实错误。",
    "",
    "type: personal_fact | preference | project_fact | source_attribution | interpretation | generalization",
    "verdict: supported | contradicted | unsupported | needs_review | subjective_ok",
    "",
    "只输出 JSON,不要任何其它文字。格式:",
    "{",
    `  "draft": "${draft}",`,
    `  "corpus": "${corpusDir}",`,
    '  "claims": [',
    '    { "claim": "", "type": "", "verdict": "", "evidence": [{"file": "", "heading": "", "quote": ""}], "reason": "" }',
    "  ],",
    '  "summary": { "supported": 0, "contradicted": 0, "unsupported": 0, "needs_review": 0, "subjective_ok": 0 }',
    "}",
    "",
    "要求:只核查、不改草稿/笔记;quote 逐字摘录;诚实——没证据就 unsupported、观点就 subjective_ok,别硬判 supported。",
  ].join("\n");
}

function parseArgs(argv: string[]): {
  draft: string;
  modelTag: string;
  dry: boolean;
} {
  const rest = argv.slice(2);
  let dry = false;
  const filtered = rest.filter((a) => {
    if (a === "dry") {
      dry = true;
      return false;
    }
    return true;
  });
  const draft = filtered[0] ?? defaultDraft;
  const modelTag = filtered[1] === "flash" ? "flash" : "pro";
  return { draft, modelTag, dry };
}

const { draft, modelTag, dry } = parseArgs(process.argv);

if (dry) {
  console.log(`[dry] draft=${draft} corpus=${corpusDir} model=${modelTag}`);
  console.log(`[dry] tool count=${all({ root: "." }).length}`);
  console.log(`[dry] system head: ${systemPrompt.slice(0, 120)}…`);
  console.log(`[dry] task head:\n${task(draft).slice(0, 280)}…`);
  process.exit(0);
}

const apiKey = Bun.env.DEEPSEEK_API_KEY;
if (!apiKey) {
  console.error("error: DEEPSEEK_API_KEY not set");
  process.exit(2);
}

fs.mkdirSync(outputDir, { recursive: true });
const tracePath = join(outputDir, `trace.${modelTag}.jsonl`);
const outPath = join(outputDir, "writing_grounding.json");

const client = createOpenAIChatClient({
  apiKey,
  baseURL: "https://api.deepseek.com",
});

const model = selectModel(
  deepseekProfile,
  modelTag === "flash"
    ? { kind: "executor_turn", difficulty: "routine" }
    : { kind: "evaluator" },
);

const result = await withTrace({ path: tracePath }, async (trace) =>
  runLoop({
    trace,
    client,
    model,
    tools: all({ root: "." }),
    messages: [system(systemPrompt), user(task(draft))],
    maxSteps: 24,
    temperature: 0.2,
  }),
);

if (!result.ok) {
  console.error("[error]", result.error);
  process.exit(1);
}

const outcome = result.value;
console.log(
  `[writing_grounding ${modelTag}] stop=${outcome.stopReason} steps=${outcome.steps}`,
);
console.log(
  `[tokens] ${outcome.final.usage.promptTokens} in / ${outcome.final.usage.completionTokens} out / ${outcome.final.usage.totalTokens} total`,
);

const answer = outcome.final.content ?? "";
const js = extractJson(answer);
if (js == null) {
  console.log("[grounding] 没能从回答里提取出 JSON");
  process.exit(1);
}

fs.writeFileSync(outPath, js);
console.log(`[output] ${outPath}`);
console.log(`[trace]  ${tracePath}`);

type Claim = {
  claim?: string;
  type?: string;
  verdict?: string;
  evidence?: Array<{ file?: string; quote?: string }>;
  reason?: string;
};

let json: { claims?: Claim[] };
try {
  json = JSON.parse(js) as { claims?: Claim[] };
} catch (e) {
  console.log(`[check] JSON 解析失败: ${String(e)}`);
  process.exit(0);
}

const claims = Array.isArray(json.claims) ? json.claims : [];
const verdicts = [
  "supported",
  "contradicted",
  "unsupported",
  "needs_review",
  "subjective_ok",
];

const badEvidence: string[] = [];
for (const c of claims) {
  const evidence = Array.isArray(c.evidence) ? c.evidence : [];
  for (const e of evidence) {
    const f = e.file ?? "";
    const q = e.quote ?? "";
    const chk = grounding.check(
      { root: "." },
      { file: corpusPath(f), quote: q },
    );
    if (!grounding.ok(chk)) {
      const short = q.length > 24 ? `${q.slice(0, 24)}…` : q;
      badEvidence.push(`${f} ⊅ ${JSON.stringify(short)}`);
    }
  }
}

console.log("\n=== writing grounding ===");
console.log(
  `claims=${claims.length}  ${verdicts
    .map((v) => `${v}=${claims.filter((c) => c.verdict === v).length}`)
    .join("  ")}`,
);
console.log(
  `evidence 逐字核验: ${
    badEvidence.length === 0
      ? "✓ 所有 quote 都能在所引笔记里逐字找到"
      : `✗ ${badEvidence.length} 处对不上(疑似编造/非逐字):\n  - ${badEvidence.join("\n  - ")}`
  }`,
);
console.log("--- 需要人看的(非 supported/subjective_ok) ---");
for (const c of claims) {
  const v = c.verdict ?? "";
  if (v !== "supported" && v !== "subjective_ok") {
    console.log(
      `  [${v}/${c.type ?? ""}] ${c.claim ?? ""}\n        理由: ${c.reason ?? ""}`,
    );
  }
}
