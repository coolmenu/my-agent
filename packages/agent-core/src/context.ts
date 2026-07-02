import type { ChatMessage } from "./chat";
import { parseMarker } from "./externalized";

export type ContextSource =
  | "system"
  | "user"
  | "assistant"
  | "tool_result"
  | "summary"
  | "memory";

export type ContextRetention =
  | { kind: "pinned" }
  | { kind: "recent" }
  | { kind: "summarizable" }
  | { kind: "droppable" }
  | { kind: "externalized"; refId: string };

export type ContextEstimate = {
  chars: number;
  tokensUpperBound: number;
};

export type ContextItem = {
  id: string;
  source: ContextSource;
  content: ChatMessage;
  estimate: ContextEstimate;
  retention: ContextRetention;
};

export type ContextBudget = {
  maxPromptTokens: number;
  reserveOutputTokens: number;
  maxToolResultChars: number;
  maxToolResultsPerTurnChars: number;
};

export type ContextPolicy =
  | { kind: "full" }
  | { kind: "sliding_window"; maxMessages: number }
  | { kind: "pinned_recent"; recentMessages: number };

export type ContextPlan = {
  messages: ChatMessage[];
  notices: string[];
  dropped: ContextItem[];
  externalizedItems: ContextItem[];
  estimatedPromptTokens: number;
};

export const CHARS_PER_TOKEN = 4;
export const JSON_CHARS_PER_TOKEN = 2;
export const MESSAGE_OVERHEAD_TOKENS = 4;

export const defaultBudget: ContextBudget = {
  maxPromptTokens: 60_000,
  reserveOutputTokens: 4_000,
  maxToolResultChars: 50_000,
  maxToolResultsPerTurnChars: 200_000,
};

function ceilDiv(a: number, b: number): number {
  return Math.floor((a + b - 1) / b);
}

const byteEncoder = new TextEncoder();

function byteLen(s: string | null | undefined): number {
  return s == null ? 0 : byteEncoder.encode(s).length;
}

function messageChars(m: ChatMessage): number {
  switch (m.role) {
    case "system":
    case "user":
      return byteLen(m.content);
    case "assistant": {
      const calls = (m.toolCalls ?? []).reduce(
        (acc, tc) =>
          acc + byteLen(tc.id) + byteLen(tc.name) + byteLen(tc.argumentsJson),
        0,
      );
      return byteLen(m.content) + byteLen(m.reasoningContent) + calls;
    }
    case "tool":
      return byteLen(m.toolCallId) + byteLen(m.content);
  }
}

function isJsonHeavy(m: ChatMessage): boolean {
  if (m.role === "tool") return true;
  if (m.role === "assistant" && (m.toolCalls?.length ?? 0) > 0) return true;
  return false;
}

export function estimateMessage(m: ChatMessage): ContextEstimate {
  const chars = messageChars(m);
  const divisor = isJsonHeavy(m) ? JSON_CHARS_PER_TOKEN : CHARS_PER_TOKEN;
  return {
    chars,
    tokensUpperBound: MESSAGE_OVERHEAD_TOKENS + ceilDiv(chars, divisor),
  };
}

function sourceOfMessage(m: ChatMessage): ContextSource {
  switch (m.role) {
    case "system":
      return "system";
    case "user":
      return "user";
    case "assistant":
      return "assistant";
    case "tool":
      return "tool_result";
  }
}

function retentionOfMessage(m: ChatMessage): ContextRetention {
  switch (m.role) {
    case "system":
      return { kind: "pinned" };
    case "user":
    case "assistant":
      return { kind: "recent" };
    case "tool": {
      const refId = parseMarker(m.content);
      return refId != null
        ? { kind: "externalized", refId }
        : { kind: "summarizable" };
    }
  }
}

export function ofHistory(messages: ChatMessage[]): ContextItem[] {
  return messages.map((m, i) => ({
    id: `item-${i}`,
    source: sourceOfMessage(m),
    content: m,
    estimate: estimateMessage(m),
    retention: retentionOfMessage(m),
  }));
}

function isPinned(it: ContextItem): boolean {
  return it.retention.kind === "pinned";
}

function isExternalized(it: ContextItem): boolean {
  return it.retention.kind === "externalized";
}

export function stringOfPolicy(policy: ContextPolicy): string {
  switch (policy.kind) {
    case "full":
      return "full";
    case "sliding_window":
      return `sliding_window:${policy.maxMessages}`;
    case "pinned_recent":
      return `pinned_recent:${policy.recentMessages}`;
  }
}

function assistantCallIds(it: ContextItem): string[] {
  if (it.content.role !== "assistant") return [];
  return (it.content.toolCalls ?? []).map((tc) => tc.id);
}

function toolResultId(it: ContextItem): string | undefined {
  if (it.content.role !== "tool") return undefined;
  return it.content.toolCallId;
}

function sanitizeToolBlocks(items: ContextItem[]): {
  kept: ContextItem[];
  dropped: ContextItem[];
} {
  const presentToolIds = items
    .map(toolResultId)
    .filter((id): id is string => id != null);

  const assistantComplete = (it: ContextItem) => {
    const ids = assistantCallIds(it);
    return ids.every((id) => presentToolIds.includes(id));
  };

  const availableIds = items
    .filter(assistantComplete)
    .flatMap(assistantCallIds);

  const keep = (it: ContextItem) => {
    if (!assistantComplete(it)) return false;
    const tid = toolResultId(it);
    if (tid != null) return availableIds.includes(tid);
    return true;
  };

  const kept: ContextItem[] = [];
  const dropped: ContextItem[] = [];
  for (const it of items) {
    (keep(it) ? kept : dropped).push(it);
  }
  return { kept, dropped };
}

function policyKeep(
  policy: ContextPolicy,
  indexed: [number, ContextItem][],
  n: number,
): (entry: [number, ContextItem]) => boolean {
  switch (policy.kind) {
    case "full":
      return () => true;
    case "sliding_window": {
      const maxMessages = Math.max(0, policy.maxMessages);
      const start = Math.max(0, n - maxMessages);
      return ([i]) => i >= start;
    }
    case "pinned_recent": {
      const recentMessages = Math.max(0, policy.recentMessages);
      const nonPinned = indexed
        .filter(([, it]) => !isPinned(it))
        .map(([i]) => i);
      const dropCount = Math.max(0, nonPinned.length - recentMessages);
      const keptNonPinned = nonPinned
        .map((i, rank) => ({ rank, i }))
        .filter(({ rank }) => rank >= dropCount)
        .map(({ i }) => i);
      return ([i, it]) => isPinned(it) || keptNonPinned.includes(i);
    }
  }
}

export function plan(options: {
  policy: ContextPolicy;
  budget: ContextBudget;
  items: ContextItem[];
}): ContextPlan {
  const { policy, budget, items } = options;
  const n = items.length;
  const indexed: [number, ContextItem][] = items.map((it, i) => [i, it]);
  const keep = policyKeep(policy, indexed, n);

  const policyKept: ContextItem[] = [];
  const policyDropped: ContextItem[] = [];
  for (const entry of indexed) {
    (keep(entry) ? policyKept : policyDropped).push(entry[1]);
  }

  const { kept: keptItems, dropped: safetyDropped } =
    sanitizeToolBlocks(policyKept);
  const dropped = [...policyDropped, ...safetyDropped];
  const messages = keptItems.map((it) => it.content);
  const externalizedItems = keptItems.filter(isExternalized);
  const estimatedPromptTokens = keptItems.reduce(
    (acc, it) => acc + it.estimate.tokensUpperBound,
    0,
  );
  const overBudget = estimatedPromptTokens > budget.maxPromptTokens;

  const notices: string[] = [];
  if (overBudget) {
    notices.push(
      `over budget: estimated ${estimatedPromptTokens} tokens > max_prompt_tokens ${budget.maxPromptTokens}`,
    );
  }
  if (policyDropped.length > 0) {
    notices.push(
      `dropped ${policyDropped.length} item(s) under policy ${stringOfPolicy(policy)}`,
    );
  }
  if (safetyDropped.length > 0) {
    notices.push(
      `dropped ${safetyDropped.length} item(s) to keep tool-call blocks valid`,
    );
  }

  return {
    messages,
    notices,
    dropped,
    externalizedItems,
    estimatedPromptTokens,
  };
}
