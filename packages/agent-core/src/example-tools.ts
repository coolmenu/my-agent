import { z } from "zod";
import { defineTool } from "./tool";
import { ok } from "./result";

export const addTool = defineTool({
  name: "add",
  description: "Add two integers and return their sum.",
  parameters: z
    .object({
      a: z.number().int().describe("first operand"),
      b: z.number().int().describe("second operand"),
    })
    .strict(),
  invoke({ a, b }) {
    return ok(String(a + b));
  },
});

export const getCurrentDateTool = defineTool({
  name: "get_current_date",
  description: "Return today's date in ISO format (YYYY-MM-DD).",
  parameters: z.object({}).strict(),
  invoke() {
    const d = new Date();
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    return ok(iso);
  },
});

export const exampleTools = [addTool, getCurrentDateTool];
