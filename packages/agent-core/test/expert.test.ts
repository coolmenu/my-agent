import { expect, test } from "bun:test";
import fs from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  aggregate,
  loadDir,
  plan,
  renderTaskPrompt,
  simulateTask,
} from "../src/expert";

function sampleExpert(
  id: string,
  name: string,
  domain: string,
  triggers: string,
): string {
  return `---
id: ${id}
name: ${name}
domain: ${domain}
triggers: ${triggers}
difficulty: routine
output_contract: Return a short handoff.
---
You are a test expert.
`;
}

test("Expert loadDir plan render aggregate", () => {
  const dir = fs.mkdtempSync(join(tmpdir(), "expert_"));
  fs.writeFileSync(
    join(dir, "writer.md"),
    sampleExpert("writer", "Writer", "writing", "write, report"),
  );
  fs.writeFileSync(
    join(dir, "engineer.md"),
    sampleExpert("engineer", "Engineer", "engineering", "agent, code"),
  );

  const experts = loadDir(dir);
  expect(experts instanceof Error).toBe(false);
  if (experts instanceof Error) return;

  expect(experts.length).toBe(2);

  const p = plan({
    request: "write a report about an agent architecture",
    experts,
  });
  expect(p.selected.length).toBe(2);
  expect(p.tasks.length).toBe(p.selected.length);

  const rendered = renderTaskPrompt(p.tasks[0]!);
  expect(rendered).toContain("Output Contract");

  const report = aggregate(
    p,
    p.tasks.map((task) => [task, simulateTask(task)]),
  );
  expect(report.startsWith("# Expert Mode Offline Report")).toBe(true);
});
