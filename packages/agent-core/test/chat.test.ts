import { expect, test } from "bun:test";
import {
  assistant,
  responseMessage,
  system,
  toolResult,
  user,
  type ChatResponse,
} from "../src/chat";
import { toolCallFromWire } from "../src/chat";

test("constructors produce expected roles", () => {
  expect(system("s").role).toBe("system");
  expect(user("u").role).toBe("user");
  expect(assistant("a").role).toBe("assistant");
  expect(toolResult("id", "c").role).toBe("tool");
});

test("responseMessage preserves content, reasoningContent, toolCalls", () => {
  const tc = toolCallFromWire("c1", "add", '{"a":1}');
  const response: ChatResponse = {
    id: "id",
    model: "m",
    content: "hi",
    reasoningContent: "think",
    toolCalls: [tc],
    finishReason: "tool_calls",
    usage: { promptTokens: 1, completionTokens: 2, totalTokens: 3 },
  };
  const msg = responseMessage(response);
  expect(msg.role).toBe("assistant");
  if (msg.role !== "assistant") return;
  expect(msg.content).toBe("hi");
  expect(msg.reasoningContent).toBe("think");
  expect(msg.toolCalls).toEqual([tc]);
});

test("toolResult uses toolCallId internally", () => {
  const m = toolResult("call_abc", "42");
  expect(m).toEqual({ role: "tool", toolCallId: "call_abc", content: "42" });
});
