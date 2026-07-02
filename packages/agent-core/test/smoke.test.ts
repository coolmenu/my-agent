import { expect, test } from "bun:test";
import { agentCoreVersion } from "../src";

test("agent core package is resolvable", () => {
  expect(agentCoreVersion).toBe("0.0.0");
});
