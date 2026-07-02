import fs from "node:fs";
import { resolve } from "./repo-tools";

export type Evidence = {
  file: string;
  lines?: [number, number];
  quote?: string;
};

export type GroundingCheck = {
  fileOk: boolean;
  rangeOk: boolean;
  quoteOk: boolean;
  quoteInRange: boolean;
  errors: string[];
};

function contains(sub: string, s: string): boolean {
  if (sub.length === 0) return true;
  for (let i = 0; i + sub.length <= s.length; i++) {
    if (s.slice(i, i + sub.length) === sub) return true;
  }
  return false;
}

function excerpt(s: string): string {
  const chars = Array.from(s);
  if (chars.length <= 40) return s;
  return chars.slice(0, 40).join("") + "…";
}

function segment(lines: string[], a: number, b: number): string {
  return lines
    .filter((_, i) => {
      const n = i + 1;
      return n >= a && n <= b;
    })
    .join("\n");
}

export function check(options: { root: string }, evidence: Evidence): GroundingCheck {
  const errors: string[] = [];
  const add = (m: string) => errors.push(m);

  const resolved = resolve({ root: options.root, path: evidence.file });
  if (!resolved.ok) {
    add(`file 无法解析: ${evidence.file} (${resolved.error})`);
    return {
      fileOk: false,
      rangeOk: evidence.lines == null,
      quoteOk: evidence.quote == null,
      quoteInRange: evidence.quote == null || evidence.lines == null,
      errors,
    };
  }

  const abs = resolved.value;
  let content = "";
  try {
    content = fs.readFileSync(abs, "utf8");
  } catch {
    content = "";
  }
  const flines = content.split("\n");
  const total = flines.length;

  let rangeOk = true;
  if (evidence.lines != null) {
    const [a, b] = evidence.lines;
    rangeOk = a >= 1 && a <= b && b <= total;
    if (!rangeOk) {
      add(`行范围 ${a}-${b} 越界(文件共 ${total} 行)`);
    }
  }

  let quoteOk = true;
  if (evidence.quote != null) {
    if (evidence.quote.trim() === "") {
      add("quote 为空或纯空白,不是有效证据");
      quoteOk = false;
    } else {
      quoteOk = contains(evidence.quote, content);
      if (!quoteOk) {
        add(`quote 未逐字出现:「${excerpt(evidence.quote)}」`);
      }
    }
  }

  let quoteInRange = true;
  if (evidence.quote != null && evidence.lines != null) {
    const [a, b] = evidence.lines;
    if (evidence.quote.trim() === "" || !rangeOk) {
      quoteInRange = false;
    } else {
      quoteInRange = contains(evidence.quote, segment(flines, a, b));
      if (!quoteInRange) {
        add(`quote 不在所引行 ${a}-${b} 内`);
      }
    }
  }

  return {
    fileOk: true,
    rangeOk,
    quoteOk,
    quoteInRange,
    errors,
  };
}

export function ok(check: GroundingCheck): boolean {
  return check.fileOk && check.rangeOk && check.quoteOk && check.quoteInRange;
}

export function locateQuote(options: {
  root: string;
  file: string;
  quote: string;
}): [number, number] | null {
  const { root, file, quote } = options;
  if (quote.trim() === "") return null;

  const resolved = resolve({ root, path: file });
  if (!resolved.ok) return null;

  let content = "";
  try {
    content = fs.readFileSync(resolved.value, "utf8");
  } catch {
    return null;
  }

  const qlen = quote.length;
  const clen = content.length;
  let off: number | null = null;
  for (let i = 0; i + qlen <= clen; i++) {
    if (content.slice(i, i + qlen) === quote) {
      off = i;
      break;
    }
  }
  if (off == null) return null;

  let nlBefore = 0;
  for (let k = 0; k < off; k++) {
    if (content[k] === "\n") nlBefore += 1;
  }
  let nlIn = 0;
  for (let k = 0; k < qlen; k++) {
    if (quote[k] === "\n") nlIn += 1;
  }
  const startLine = 1 + nlBefore;
  return [startLine, startLine + nlIn];
}
