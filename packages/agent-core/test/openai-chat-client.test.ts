import { expect, test } from "bun:test";
import {
  mapMessageToSdk,
  mapRequestToSdkBody,
  mapResponseFromSdk,
  mapToolChoice,
  mapToolsToSdk,
} from "../src/openai-chat-client";
import { assistant, system, toolCallFromWire, user } from "../src/chat";
import type OpenAI from "openai";

test("tool choice mapping", () => {
  expect(mapToolChoice("auto")).toBe("auto");
  expect(mapToolChoice("none")).toBe("none");
  expect(mapToolChoice("required")).toBe("required");
  expect(mapToolChoice({ type: "function", name: "add" })).toEqual({
    type: "function",
    function: { name: "add" },
  });
});

test("request mapping sends tools in function wrapper shape", () => {
  const tools = mapToolsToSdk([
    { name: "add", parameters: { type: "object", properties: {} } },
  ]);
  expect(tools?.[0]?.type).toBe("function");
  if (tools?.[0]?.type === "function") {
    expect(tools[0].function.name).toBe("add");
  }
});

test("plain assistant omits tool_calls", () => {
  const sdk = mapMessageToSdk(assistant("plain"));
  expect(sdk.role).toBe("assistant");
  expect("tool_calls" in sdk).toBe(false);
});

test("assistant message maps reasoning_content", () => {
  const sdk = mapMessageToSdk({
    role: "assistant",
    content: "c",
    reasoningContent: "r",
  });
  expect((sdk as { reasoning_content?: string }).reasoning_content).toBe("r");
  expect("tool_calls" in sdk).toBe(false);
});

test("assistant with tool calls includes tool_calls", () => {
  const tc = toolCallFromWire("c1", "add", "{}");
  const sdk = mapMessageToSdk({
    role: "assistant",
    content: null,
    toolCalls: [tc],
  });
  expect("tool_calls" in sdk).toBe(true);
  if (!("tool_calls" in sdk) || sdk.tool_calls == null) return;
  expect(sdk.tool_calls).toHaveLength(1);
});

test("response mapping parses valid tool args", () => {
  const json = {
    id: "id",
    model: "m",
    choices: [
      {
        finish_reason: "tool_calls",
        message: {
          role: "assistant",
          content: null,
          tool_calls: [
            {
              id: "c1",
              type: "function",
              function: { name: "add", arguments: '{"a":1}' },
            },
          ],
        },
      },
    ],
    usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 },
  } as unknown as OpenAI.Chat.Completions.ChatCompletion;
  const result = mapResponseFromSdk(json);
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.value.toolCalls[0]!.arguments.ok).toBe(true);
});

test("response mapping records invalid tool args as err", () => {
  const json = {
    id: "id",
    model: "m",
    choices: [
      {
        finish_reason: "tool_calls",
        message: {
          role: "assistant",
          content: null,
          tool_calls: [
            {
              id: "c1",
              type: "function",
              function: { name: "add", arguments: "{bad" },
            },
          ],
        },
      },
    ],
    usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 },
  } as unknown as OpenAI.Chat.Completions.ChatCompletion;
  const result = mapResponseFromSdk(json);
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.value.toolCalls[0]!.arguments.ok).toBe(false);
});

test("usage mapping preserves cache hit/miss when present", () => {
  const json = {
    id: "id",
    model: "m",
    choices: [
      {
        finish_reason: "stop",
        message: { role: "assistant", content: "ok" },
      },
    ],
    usage: {
      prompt_tokens: 10,
      completion_tokens: 5,
      total_tokens: 15,
      prompt_cache_hit_tokens: 3,
      prompt_cache_miss_tokens: 7,
    },
  } as unknown as OpenAI.Chat.Completions.ChatCompletion;
  const result = mapResponseFromSdk(json);
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.value.usage.promptCacheHitTokens).toBe(3);
  expect(result.value.usage.promptCacheMissTokens).toBe(7);
});
