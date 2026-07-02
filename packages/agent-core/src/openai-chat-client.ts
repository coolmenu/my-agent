import OpenAI from "openai";
import type {
  ChatCompletionMessageParam,
  ChatCompletionTool,
  ChatCompletionToolChoiceOption,
} from "openai/resources/chat/completions";
import type { ChatMessage, ChatRequest, ChatResponse, ToolChoice } from "./chat";
import { parseToolArgumentsJson, toolCallFromWire } from "./chat";
import type { ApiError } from "./api-error";
import { err, ok, type Result } from "./result";

export interface ChatClient {
  create(req: ChatRequest): Promise<Result<ChatResponse, ApiError>>;
}

export function mapToolChoice(choice?: ToolChoice): ChatCompletionToolChoiceOption | undefined {
  if (choice == null) return undefined;
  if (choice === "auto") return "auto";
  if (choice === "none") return "none";
  if (choice === "required") return "required";
  return { type: "function", function: { name: choice.name } };
}

export function mapMessageToSdk(m: ChatMessage): ChatCompletionMessageParam {
  switch (m.role) {
    case "system":
      return { role: "system", content: m.content };
    case "user":
      return { role: "user", content: m.content };
    case "assistant": {
      const toolCalls = m.toolCalls ?? [];
      const msg: ChatCompletionMessageParam = {
        role: "assistant",
        content: m.content ?? null,
        ...(toolCalls.length > 0
          ? {
              tool_calls: toolCalls.map((tc) => ({
                id: tc.id,
                type: "function" as const,
                function: { name: tc.name, arguments: tc.argumentsJson },
              })),
            }
          : {}),
      };
      if (m.reasoningContent != null) {
        (msg as unknown as Record<string, unknown>).reasoning_content =
          m.reasoningContent;
      }
      return msg;
    }
    case "tool":
      return { role: "tool", tool_call_id: m.toolCallId, content: m.content };
  }
}

export function mapToolsToSdk(
  tools: ChatRequest["tools"],
): ChatCompletionTool[] | undefined {
  if (tools == null || tools.length === 0) return undefined;
  return tools.map((t) => ({
    type: "function",
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    },
  }));
}

export function mapRequestToSdkBody(req: ChatRequest): OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming {
  return {
    model: req.model,
    messages: req.messages.map(mapMessageToSdk),
    tools: mapToolsToSdk(req.tools),
    tool_choice: mapToolChoice(req.toolChoice),
    temperature: req.temperature,
    max_tokens: req.maxTokens,
    stream: false,
  };
}

type RawUsage = {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
  prompt_cache_hit_tokens?: number;
  prompt_cache_miss_tokens?: number;
};

export function mapResponseFromSdk(
  json: OpenAI.Chat.Completions.ChatCompletion,
): Result<ChatResponse, ApiError> {
  const choice = json.choices[0];
  if (choice == null) {
    return err({
      kind: "decode",
      message: "choices is empty",
      bodyExcerpt: JSON.stringify(json).slice(0, 500),
    });
  }
  const msg = choice.message;
  const toolCalls = (msg.tool_calls ?? []).map((tc) => {
    if (tc.type !== "function") {
      return toolCallFromWire(tc.id, "", "{}");
    }
    return toolCallFromWire(
      tc.id,
      tc.function.name,
      tc.function.arguments ?? "{}",
    );
  });
  const usage = json.usage as RawUsage | undefined;
  return ok({
    id: json.id,
    model: json.model,
    content: msg.content,
    reasoningContent:
      (msg as { reasoning_content?: string | null }).reasoning_content ?? null,
    toolCalls,
    finishReason: choice.finish_reason ?? "stop",
    usage: {
      promptTokens: usage?.prompt_tokens ?? 0,
      completionTokens: usage?.completion_tokens ?? 0,
      totalTokens: usage?.total_tokens ?? 0,
      promptCacheHitTokens: usage?.prompt_cache_hit_tokens,
      promptCacheMissTokens: usage?.prompt_cache_miss_tokens,
    },
  });
}

export function mapSdkError(error: unknown): ApiError {
  if (error != null && typeof error === "object" && "status" in error) {
    const e = error as {
      status?: number;
      message?: string;
      error?: { param?: string; message?: string };
      headers?: Headers;
    };
    const message = e.message ?? e.error?.message ?? "request failed";
    const status = e.status ?? 0;
    if (status === 401 || status === 403) {
      return { kind: "auth", message };
    }
    if (status === 429) {
      const retryAfter = e.headers?.get("retry-after");
      return {
        kind: "rate_limit",
        message,
        retryAfter: retryAfter != null ? Number(retryAfter) : undefined,
      };
    }
    if (status === 400) {
      return { kind: "bad_request", message, param: e.error?.param };
    }
    if (status >= 500) {
      return { kind: "server_error", status, message };
    }
    return { kind: "server_error", status, message };
  }
  return {
    kind: "network",
    message: error instanceof Error ? error.message : String(error),
  };
}

export function createOpenAIChatClient(options: {
  apiKey: string;
  baseURL?: string;
}): ChatClient {
  const client = new OpenAI({
    apiKey: options.apiKey,
    baseURL: options.baseURL,
  });
  return {
    async create(req) {
      try {
        const response = await client.chat.completions.create(
          mapRequestToSdkBody(req),
        );
        return mapResponseFromSdk(response);
      } catch (e) {
        return err(mapSdkError(e));
      }
    },
  };
}
