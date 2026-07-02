import type { ChatClient } from "./openai-chat-client";
import type { ChatMessage, ChatResponse } from "./chat";
import { responseMessage, toolResult } from "./chat";
import {
  defaultBudget,
  ofHistory,
  plan,
  stringOfPolicy,
  type ContextBudget,
  type ContextPolicy,
} from "./context";
import {
  createStore,
  createTurnState,
  maybeExternalizeForTurn,
  parseMarker,
  readRefTool,
} from "./externalized";
import { err, ok, type Result } from "./result";
import type { ApiError } from "./api-error";
import type { Trace } from "./trace";
import { cacheUsageFromTokens, createTrace } from "./trace";
import { dispatch, type AgentTool } from "./tool";

export type StopReason = "completed" | "max_steps_reached";

export type LoopOutcome = {
  stopReason: StopReason;
  final: ChatResponse;
  history: ChatMessage[];
  steps: number;
};

export type LoopOptions = {
  client: ChatClient;
  model: string;
  tools: AgentTool[];
  messages: ChatMessage[];
  maxSteps: number;
  trace?: Trace;
  contextPolicy?: ContextPolicy;
  contextBudget?: ContextBudget;
  contextHardLimit?: number;
  temperature?: number;
  maxTokens?: number;
  toolChoice?: import("./chat").ToolChoice;
};

const EXTERNAL_PREVIEW_CHARS = 1024;

function sortTools(tools: AgentTool[]): AgentTool[] {
  return [...tools].sort((a, b) => a.spec.name.localeCompare(b.spec.name));
}

function externalizeReply(options: {
  store: ReturnType<typeof createStore>;
  turnState: ReturnType<typeof createTurnState>;
  trace: Trace;
  step: number;
  callIndex: number;
  name: string;
  toolCallId: string;
  content: string;
  contextBudget: ContextBudget;
}): ChatMessage {
  const {
    store,
    turnState,
    trace,
    step,
    callIndex,
    name,
    toolCallId,
    content,
    contextBudget,
  } = options;
  if (name === "read_ref") {
    return toolResult(toolCallId, content);
  }
  const turnDecision = maybeExternalizeForTurn({
    store,
    turnState,
    step,
    callIndex,
    maxInlineChars: contextBudget.maxToolResultChars,
    maxTurnChars: contextBudget.maxToolResultsPerTurnChars,
    previewChars: EXTERNAL_PREVIEW_CHARS,
    content,
  });
  if (turnDecision.turnCapExceeded) {
    trace.record({
      event: "context_notice",
      step,
      message: `per-turn tool-result budget exceeded: cumulative ${turnDecision.cumulativeChars} chars > max ${contextBudget.maxToolResultsPerTurnChars}; externalizing this and later tool results`,
      visible_in_message: false,
    });
  }
  if (turnDecision.decision.kind === "inline") {
    return toolResult(toolCallId, turnDecision.decision.content);
  }
  trace.record({
    event: "tool_externalized",
    step,
    tool_call_id: toolCallId,
    ref_id: turnDecision.decision.refId,
    full_chars: turnDecision.decision.fullChars,
    preview_chars: turnDecision.decision.previewChars,
  });
  return toolResult(toolCallId, turnDecision.decision.content);
}

export async function runLoop(
  options: LoopOptions,
): Promise<Result<LoopOutcome, ApiError>> {
  if (options.maxSteps < 1) {
    throw new Error("runLoop: maxSteps must be >= 1");
  }

  const trace = options.trace ?? createTrace();
  const contextPolicy = options.contextPolicy ?? { kind: "full" };
  const contextBudget = options.contextBudget ?? defaultBudget;
  const store = createStore();
  const tools = sortTools([...options.tools, readRefTool(store)]);
  const toolNames = tools.map((t) => t.spec.name);
  const toolSpecs = tools.map((t) => t.spec);

  let history = [...options.messages];

  for (let step = 1; step <= options.maxSteps; step++) {
    const items = ofHistory(history);
    const contextPlan = plan({ policy: contextPolicy, budget: contextBudget, items });

    trace.record({
      event: "context_plan",
      policy: stringOfPolicy(contextPolicy),
      input_items: items.length,
      output_messages: contextPlan.messages.length,
      estimated_prompt_tokens: contextPlan.estimatedPromptTokens,
      budget_prompt_tokens: contextBudget.maxPromptTokens,
      dropped_items: contextPlan.dropped.length,
      externalized_items: contextPlan.externalizedItems.length,
      over_budget: contextPlan.estimatedPromptTokens > contextBudget.maxPromptTokens,
    });

    for (const message of contextPlan.notices) {
      trace.record({
        event: "context_notice",
        step,
        message,
        visible_in_message: false,
      });
    }

    if (
      options.contextHardLimit != null &&
      contextPlan.estimatedPromptTokens > options.contextHardLimit
    ) {
      const message = `context hard limit exceeded: estimated ${contextPlan.estimatedPromptTokens} prompt tokens > limit ${options.contextHardLimit}`;
      trace.record({
        event: "context_notice",
        step,
        message,
        visible_in_message: false,
      });
      return err({ kind: "bad_request", message });
    }

    trace.record({
      event: "model_request",
      step,
      model: options.model,
      message_count: contextPlan.messages.length,
      tool_names: toolNames,
    });

    const responseResult = await options.client.create({
      model: options.model,
      messages: contextPlan.messages,
      tools: toolSpecs,
      temperature: options.temperature,
      maxTokens: options.maxTokens,
      toolChoice: options.toolChoice,
    });

    if (!responseResult.ok) {
      return responseResult;
    }

    const response = responseResult.value;
    trace.record({
      event: "model_response",
      step,
      id: response.id,
      model: response.model,
      finish_reason: response.finishReason,
      content: response.content ?? null,
      tool_calls: response.toolCalls.length,
      usage: {
        prompt_tokens: response.usage.promptTokens,
        completion_tokens: response.usage.completionTokens,
        total_tokens: response.usage.totalTokens,
        cache: cacheUsageFromTokens(
          response.usage.promptTokens,
          response.usage.promptCacheHitTokens,
          response.usage.promptCacheMissTokens,
        ),
      },
    });

    history = [...history, responseMessage(response)];

    if (response.toolCalls.length === 0) {
      trace.record({
        event: "loop_stop",
        step,
        reason: "completed",
      });
      return ok({
        stopReason: "completed",
        final: response,
        history,
        steps: step,
      });
    }

    for (const tc of response.toolCalls) {
      trace.record({
        event: "tool_call",
        step,
        id: tc.id,
        name: tc.name,
        arguments: tc.argumentsJson,
        arguments_valid: tc.arguments.ok,
      });
    }

    if (step >= options.maxSteps) {
      trace.record({
        event: "loop_stop",
        step,
        reason: "max_steps_reached",
      });
      return ok({
        stopReason: "max_steps_reached",
        final: response,
        history,
        steps: step,
      });
    }

    const turnState = createTurnState();
    const toolReplies: { tc: (typeof response.toolCalls)[number]; visible: ChatMessage }[] =
      [];
    for (let callIndex = 0; callIndex < response.toolCalls.length; callIndex++) {
      const tc = response.toolCalls[callIndex]!;
      const reply = await dispatch(tools, tc);
      const visible =
        reply.role === "tool"
          ? externalizeReply({
              store,
              turnState,
              trace,
              step,
              callIndex,
              name: tc.name,
              toolCallId: reply.toolCallId,
              content: reply.content,
              contextBudget,
            })
          : reply;
      toolReplies.push({ tc, visible });
    }
    for (const { tc, visible } of toolReplies) {
      trace.record({
        event: "tool_result",
        step,
        tool_call_id: visible.role === "tool" ? visible.toolCallId : tc.id,
        content: visible.role === "tool" ? visible.content : "",
      });
      history.push(visible);
    }
  }

  throw new Error("runLoop: unreachable");
}
