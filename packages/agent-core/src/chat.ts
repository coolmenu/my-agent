import type { Result } from "./result";
import { ok, err } from "./result";

export type ToolCall = {
  id: string;
  name: string;
  argumentsJson: string;
  arguments: Result<unknown, string>;
};

export type ChatMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string }
  | {
      role: "assistant";
      content?: string | null;
      reasoningContent?: string | null;
      toolCalls?: ToolCall[];
    }
  | { role: "tool"; toolCallId: string; content: string };

export type ChatToolSpec = {
  name: string;
  description?: string;
  parameters: Record<string, unknown>;
};

export type ToolChoice =
  | "auto"
  | "none"
  | "required"
  | { type: "function"; name: string };

export type Usage = {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  promptCacheHitTokens?: number;
  promptCacheMissTokens?: number;
};

export type ChatResponse = {
  id: string;
  model: string;
  content?: string | null;
  reasoningContent?: string | null;
  toolCalls: ToolCall[];
  finishReason: string;
  usage: Usage;
};

export type ChatRequest = {
  model: string;
  messages: ChatMessage[];
  tools?: ChatToolSpec[];
  toolChoice?: ToolChoice;
  temperature?: number;
  maxTokens?: number;
};

export function system(content: string): ChatMessage {
  return { role: "system", content };
}

export function user(content: string): ChatMessage {
  return { role: "user", content };
}

export function assistant(content: string): ChatMessage {
  return { role: "assistant", content, toolCalls: [] };
}

export function toolResult(toolCallId: string, content: string): ChatMessage {
  return { role: "tool", toolCallId, content };
}

export function responseMessage(response: ChatResponse): ChatMessage {
  return {
    role: "assistant",
    content: response.content,
    reasoningContent: response.reasoningContent,
    toolCalls: response.toolCalls,
  };
}

export function parseToolArgumentsJson(
  argumentsJson: string,
): Result<unknown, string> {
  try {
    return ok(JSON.parse(argumentsJson) as unknown);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return err(message);
  }
}

export function toolCallFromWire(
  id: string,
  name: string,
  argumentsJson: string,
): ToolCall {
  return { id, name, argumentsJson, arguments: parseToolArgumentsJson(argumentsJson) };
}
