import { appendFileSync, closeSync, openSync } from "node:fs";
import { utf8SafePrefix } from "./utf8";

export type CacheUsage = {
  hit_tokens: number | null;
  miss_tokens: number | null;
  hit_rate: number | null;
};

export type TraceEvent =
  | {
      event: "model_request";
      step: number;
      model: string;
      message_count: number;
      tool_names: string[];
    }
  | {
      event: "model_response";
      step: number;
      id: string;
      model: string;
      finish_reason: string;
      content: string | null;
      tool_calls: number;
      usage: {
        prompt_tokens: number;
        completion_tokens: number;
        total_tokens: number;
        cache: CacheUsage;
      };
    }
  | {
      event: "tool_call";
      step: number;
      id: string;
      name: string;
      arguments: string;
      arguments_valid: boolean;
    }
  | {
      event: "tool_result";
      step: number;
      tool_call_id: string;
      content: string;
    }
  | {
      event: "tool_externalized";
      step: number;
      tool_call_id: string;
      ref_id: string;
      full_chars: number;
      preview_chars: number;
    }
  | {
      event: "context_plan";
      policy: string;
      input_items: number;
      output_messages: number;
      estimated_prompt_tokens: number;
      budget_prompt_tokens: number;
      dropped_items: number;
      externalized_items: number;
      over_budget: boolean;
    }
  | {
      event: "context_notice";
      step: number;
      message: string;
      visible_in_message: boolean;
    }
  | {
      event: "loop_stop";
      step: number;
      reason: string;
    };

const TRACE_EXCERPT_LIMIT = 500;

export function excerpt(s: string, limit = TRACE_EXCERPT_LIMIT): string {
  const bytes = new TextEncoder().encode(s);
  if (bytes.length <= limit) return s;
  return utf8SafePrefix(s, limit) + "...(truncated)";
}

export function traceEventToJson(event: TraceEvent): Record<string, unknown> {
  switch (event.event) {
    case "model_request":
      return {
        event: "model_request",
        step: event.step,
        model: event.model,
        message_count: event.message_count,
        tool_names: event.tool_names,
      };
    case "model_response":
      return {
        event: "model_response",
        step: event.step,
        id: event.id,
        model: event.model,
        finish_reason: event.finish_reason,
        content: event.content == null ? null : excerpt(event.content),
        tool_calls: event.tool_calls,
        usage: {
          prompt_tokens: event.usage.prompt_tokens,
          completion_tokens: event.usage.completion_tokens,
          total_tokens: event.usage.total_tokens,
          cache: {
            hit_tokens: event.usage.cache.hit_tokens,
            miss_tokens: event.usage.cache.miss_tokens,
            hit_rate: event.usage.cache.hit_rate,
          },
        },
      };
    case "tool_call":
      return {
        event: "tool_call",
        step: event.step,
        id: event.id,
        name: event.name,
        arguments: excerpt(event.arguments),
        arguments_valid: event.arguments_valid,
      };
    case "tool_result":
      return {
        event: "tool_result",
        step: event.step,
        tool_call_id: event.tool_call_id,
        content: excerpt(event.content),
      };
    case "tool_externalized":
      return { ...event };
    case "context_plan":
      return { ...event };
    case "context_notice":
      return { ...event };
    case "loop_stop":
      return { ...event };
  }
}

export type Trace = {
  events(): TraceEvent[];
  record(event: TraceEvent): void;
  close(): void;
};

type TraceState = {
  events: TraceEvent[];
  fd: number | null;
};

export function createTrace(options?: { path?: string }): Trace {
  const state: TraceState = {
    events: [],
    fd: options?.path != null ? openSync(options.path, "w") : null,
  };

  return {
    events() {
      return [...state.events];
    },
    record(event) {
      state.events.push(event);
      if (state.fd != null) {
        appendFileSync(state.fd, JSON.stringify(traceEventToJson(event)) + "\n");
      }
    },
    close() {
      if (state.fd != null) {
        closeSync(state.fd);
        state.fd = null;
      }
    },
  };
}

export async function withTrace<T>(
  options: { path?: string },
  fn: (trace: Trace) => Promise<T>,
): Promise<T> {
  const trace = createTrace(options);
  try {
    return await fn(trace);
  } finally {
    trace.close();
  }
}

export function cacheUsageFromTokens(
  promptTokens: number,
  hit?: number,
  miss?: number,
): CacheUsage {
  const hit_tokens = hit ?? null;
  const miss_tokens = miss ?? null;
  const hit_rate =
    hit_tokens != null && promptTokens > 0 ? hit_tokens / promptTokens : null;
  return { hit_tokens, miss_tokens, hit_rate };
}
