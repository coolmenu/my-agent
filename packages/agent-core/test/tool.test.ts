import { expect, test } from "bun:test";
import { z } from "zod";
import { err, ok } from "../src/result";
import { defineTool, dispatch } from "../src/tool";
import { toolCallFromWire } from "../src/chat";

const addTool = defineTool({
  name: "add",
  description: "Add two integers",
  parameters: z
    .object({
      a: z.number().int(),
      b: z.number().int(),
    })
    .strict(),
  invoke({ a, b }) {
    return ok(String(a + b));
  },
});

test("successful add tool returns 42", async () => {
  const call = toolCallFromWire("c1", "add", '{"a":17,"b":25}');
  const msg = await dispatch([addTool], call);
  expect(msg.role).toBe("tool");
  if (msg.role === "tool") expect(msg.content).toBe("42");
});

test("unknown tool is flattened to tool message", async () => {
  const call = toolCallFromWire("c1", "nope", "{}");
  const msg = await dispatch([addTool], call);
  if (msg.role === "tool") {
    expect(msg.content).toBe('error: unknown tool "nope"');
  }
});

test("invalid JSON args are flattened", async () => {
  const call = {
    id: "c1",
    name: "add",
    argumentsJson: "{bad",
    arguments: { ok: false as const, error: "Unexpected token" },
  };
  const msg = await dispatch([addTool], call);
  if (msg.role === "tool") {
    expect(msg.content.startsWith("error: invalid JSON arguments:")).toBe(true);
  }
});

test("Zod parse failure is flattened", async () => {
  const call = toolCallFromWire("c1", "add", '{"a":"x","b":1}');
  const msg = await dispatch([addTool], call);
  if (msg.role === "tool") expect(msg.content.startsWith("error:")).toBe(true);
});

test("invoke err is flattened", async () => {
  const bad = defineTool({
    name: "bad",
    parameters: z.object({}).strict(),
    invoke() {
      return err("boom");
    },
  });
  const call = toolCallFromWire("c1", "bad", "{}");
  const msg = await dispatch([bad], call);
  if (msg.role === "tool") expect(msg.content).toBe("error: boom");
});

test("invoke throw is flattened", async () => {
  const boom = defineTool({
    name: "boom",
    parameters: z.object({}).strict(),
    invoke() {
      throw new Error("kaboom");
    },
  });
  const call = toolCallFromWire("c1", "boom", "{}");
  const msg = await dispatch([boom], call);
  if (msg.role === "tool") {
    expect(msg.content.startsWith("error: tool exception:")).toBe(true);
  }
});

test("readOnly and parallelSafe defaults and explicit values", () => {
  const t = defineTool({
    name: "t",
    readOnly: true,
    parallelSafe: true,
    parameters: z.object({}).strict(),
    invoke() {
      return ok("x");
    },
  });
  expect(t.readOnly).toBe(true);
  expect(t.parallelSafe).toBe(true);
  const d = defineTool({
    name: "d",
    parameters: z.object({}).strict(),
    invoke() {
      return ok("x");
    },
  });
  expect(d.readOnly).toBe(false);
  expect(d.parallelSafe).toBe(false);
});

test("generated schema has object shape", () => {
  expect(addTool.spec.parameters.type).toBe("object");
});
