export const taskBody = `P3 task from docs/AGENT_SELF_REVIEW_IMPROVEMENT_PLAN.md:

Replace the hardcoded \`read_ref\` string exemption in the Agent loop with tool metadata.

Current state: \`lib/agent.ml\` decides whether to externalize a tool result with a hardcoded name check \`when not (String.equal name "read_ref")\`. This couples the loop to one tool name and is fragile if any other tool also needs to be exempt from result externalization.`;

export const scope = `- Read \`lib/agent.ml\` (the externalize_reply / dispatch path), \`lib/agent_tool.ml\`, \`lib/agent_tool.mli\`, \`lib/agent_externalized.ml\` (read_ref_tool), and \`test/test_externalized.ml\`.
- Add an \`externalize_result\` bool field to \`Agent_tool.t\` (default true); set it false for read_ref_tool; make the loop consult the tool metadata instead of matching the name string.
- Do not touch memory, Obsidian, model routing, or artifact helpers.`;

export const acceptance = `- \`read_ref\` results stay exempt from re-externalization (behavior unchanged).
- The exemption is driven by tool metadata, not a hardcoded name: a second tool with \`externalize_result=false\` is also exempt — demonstrate with a test.
- \`dune runtest\` passes.`;

export const diffFormat =
  "Proposed unified diff in a fenced ```diff block — minimal, and it should compile.";

export const seditFormat = `Proposed structured edits in a fenced \`\`\`json block:
{ "edits": [ { "file": "...", "old": "exact verbatim snippet, unique in the file", "new": "..." } ], "verification": "the last structured_edit result — must be ok=true" }
The final answer must be reviewable on its own: include the edits and the passing verification, not only the tool-call trace.`;

export const checkPatchClause = `Tool discipline: you have a \`check_patch\` tool. It validates a unified diff in a clean throwaway worktree (git apply + dune runtest) and returns structured truth — which stage (apply_check / apply / runtest) passed or failed, plus an error excerpt. Before you present the proposed diff in your final answer, you MUST call check_patch on it and iterate until it returns ok=true. If it still fails after 2 repair attempts, stop and present a failure report (the last check_patch result and what you could not fix) instead of a final diff. Never claim a diff is final unless check_patch returned ok=true. check_patch does not modify the repository; you stay read-only.`;

export const structuredEditClause = `Tool discipline: you have a \`structured_edit\` tool. Give it your edits as {file, old, new}; it applies them atomically in a clean throwaway worktree and runs dune runtest, returning structured truth (structured_edit / runtest stages + error excerpt). Each \`old\` must be a verbatim snippet that occurs exactly once in its file; on a miss you get not_found / multiple_matches and should re-read or add surrounding context. Before presenting your final answer, you MUST call structured_edit and iterate until it returns ok=true. If it still fails after 2 repair attempts, stop and present a failure report instead of final edits. Never claim your edits are final unless structured_edit returned ok=true. It does not modify the repository; you stay read-only.`;

export const structuredEditClauseDetailed = `Tool discipline: you have a \`structured_edit\` tool. Give it your edits as {file, old, new}; it applies them atomically in a clean throwaway worktree and runs dune runtest, returning structured truth (structured_edit / runtest stages + error excerpt). Each \`old\` must be a verbatim snippet copied from read_file output that occurs exactly once in its file — keep it small and unique; on a miss you get not_found / multiple_matches and must re-read the file and copy an exact snippet, never guess. Before presenting your final answer, you MUST call structured_edit and iterate until it returns ok=true. If it still fails after 2 repair attempts, stop and present a failure report instead of final edits. Never claim your edits are final unless structured_edit returned ok=true. It does not modify the repository; you stay read-only.`;
