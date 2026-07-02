import { z } from "zod";
import type { ChatMessage, ChatToolSpec, ToolCall } from "./chat";
import { toolResult } from "./chat";
import type { Result } from "./result";
import { ok, err } from "./result";

export type AgentTool = {
  spec: ChatToolSpec;
  readOnly: boolean;
  parallelSafe: boolean;
  parse: (input: unknown) => Result<unknown, string>;
  invoke: (
    args: unknown,
  ) => Promise<Result<string, string>> | Result<string, string>;
};

export function defineTool<T extends z.ZodType>(def: {
  name: string;
  description?: string;
  readOnly?: boolean;
  parallelSafe?: boolean;
  parameters: T;
  invoke: (
    args: z.infer<T>,
  ) => Promise<Result<string, string>> | Result<string, string>;
}): AgentTool {
  const parameters = z.toJSONSchema(def.parameters) as Record<string, unknown>;
  return {
    spec: {
      name: def.name,
      description: def.description,
      parameters,
    },
    readOnly: def.readOnly ?? false,
    parallelSafe: def.parallelSafe ?? false,
    parse(input: unknown) {
      const parsed = def.parameters.safeParse(input);
      if (!parsed.success) {
        return err(parsed.error.message);
      }
      return ok(parsed.data);
    },
    invoke(args: unknown) {
      const parsed = def.parameters.safeParse(args);
      if (!parsed.success) {
        return err(parsed.error.message);
      }
      return def.invoke(parsed.data);
    },
  };
}

export async function dispatch(
  tools: AgentTool[],
  call: ToolCall,
): Promise<ChatMessage> {
  const content = await dispatchContent(tools, call);
  return toolResult(call.id, content);
}

async function dispatchContent(
  tools: AgentTool[],
  call: ToolCall,
): Promise<string> {
  const tool = tools.find((t) => t.spec.name === call.name);
  if (!tool) {
    return `error: unknown tool "${call.name}"`;
  }
  if (!call.arguments.ok) {
    return `error: invalid JSON arguments: ${call.arguments.error}`;
  }
  const parsed = tool.parse(call.arguments.value);
  if (!parsed.ok) {
    return `error: ${parsed.error}`;
  }
  try {
    const result = await tool.invoke(parsed.value);
    if (!result.ok) {
      return `error: ${result.error}`;
    }
    return result.value;
  } catch (e) {
    return `error: tool exception: ${e instanceof Error ? e.message : String(e)}`;
  }
}
