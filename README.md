# Traceforge

[![CI](https://github.com/coolmenu/my-agent/actions/workflows/ci.yml/badge.svg)](https://github.com/coolmenu/my-agent/actions/workflows/ci.yml)

A minimal, teachable **TypeScript/Bun agent runtime**. The goal is not another
large SDK — it is to make core agent mechanics visible, testable, and replayable:

- agent loops with tool dispatch
- context planning and externalized tool results
- JSONL tracing for replay and debugging
- repo tools, grounding checks, and disposable patch validation
- memory with trust-based conflict resolution
- expert routing for multi-specialist workflows

The codebase is intentionally small. Each module teaches one idea and ships with
demos and tests you can run locally.

## Requirements

- [Bun](https://bun.sh) 1.1+
- [Git](https://git-scm.com/) for coding-worker and patch-validation demos
- A [DeepSeek](https://platform.deepseek.com/) API key for live demos (`DEEPSEEK_API_KEY`)

## Quick start

```sh
git clone https://github.com/coolmenu/my-agent.git
cd my-agent
bun install

# Live loop demo (writes demos/agent_loop_ts/last_trace.jsonl)
export DEEPSEEK_API_KEY=your_key
bun demos/agent_loop_ts/main.ts
```

Offline demos need no API key:

```sh
bun demos/memory_update_ts/main.ts
bun demos/context_plan_over_budget_ts/main.ts
bun demos/expert_mode_ts/main.ts
```

Run the full test suite:

```sh
bun test
bun run typecheck
```

## Package layout

```
packages/agent-core/   @my-agent/core — loop, tools, context, trace, memory, …
demos/*_ts/            runnable teaching demos (API + offline)
scripts/               trace comparison and prose patch helpers
prompts/               prompt assets used by select demos
```

### Core modules (`@my-agent/core`)

| Module | Role |
| --- | --- |
| `loop` | Multi-step agent loop: model → tools → history → repeat |
| `tool` | Tool specs, Zod validation, dispatch with errors as tool messages |
| `context` | Context policies (full, sliding window, pinned) and budget planning |
| `externalized` | Oversized tool results stored by ref; `read_ref` paging |
| `trace` | Stable JSONL trace schema for replay and debugging |
| `openai-chat-client` | OpenAI-compatible chat API (DeepSeek tested) |
| `repo-tools` | Read-only repo tools: list, read, slice, search |
| `memory` | Trust-ordered facts with supersession and budgeted recall |
| `model` | Flash/Pro routing policy for DeepSeek workloads |
| `grounding` | Verbatim quote verification against repo files |
| `checkPatch` | Disposable git worktree: validate unified diffs + `bun test` |
| `structuredEdit` | Atomic search/replace edits with verification |
| `expert` | Load expert cards, select specialists, render task prompts |

## Demo index

| Demo | Command | Notes |
| --- | --- | --- |
| OpenAI hello | `bun demos/openai_hello_ts/main.ts` | Single chat completion |
| OpenAI lib | `bun demos/openai_lib_ts/main.ts` | Client wrapper |
| OpenAI tools | `bun demos/openai_tools_ts/main.ts` | Manual 2-turn tool protocol |
| Agent tools | `bun demos/agent_tools_ts/main.ts` | Tool dispatch |
| Agent loop | `bun demos/agent_loop_ts/main.ts` | Full loop + JSONL trace |
| Context over budget | `bun demos/context_plan_over_budget_ts/main.ts` | Offline |
| Tool externalize | `bun demos/context_tool_result_externalize_ts/main.ts` | Offline |
| Memory update | `bun demos/memory_update_ts/main.ts` | Offline |
| Coding worker P0 | `bun demos/coding_worker_p0_ts/main.ts flash dry` | Dry-run prompt assembly |
| Coding worker structured | `bun demos/coding_worker_structured_ts/main.ts flash dry` | Dry-run |
| Writing grounding | `bun demos/writing_grounding_ts/main.ts flash dry` | Corpus audit (live needs API) |
| Symbol grounding | `bun demos/symbol_grounding_ts/main.ts` | Offline symbol checker |
| Expert mode | `bun demos/expert_mode_ts/main.ts` | Offline expert routing |

Add `dry` to coding-worker demos to inspect prompts without calling the API.

For live coding-worker runs you need `git`, `DEEPSEEK_API_KEY`, and a clean repo
with at least one commit — workers use detached git worktrees under `/tmp`.

`check_patch` and `structured_edit` also use disposable worktrees and run
`bun test` (or `bunx tsc --noEmit` with `profile: "build"`) inside the sandbox.

## Environment

Copy `.env.example` to `.env` at the repo root (Bun loads it automatically):

```sh
DEEPSEEK_API_KEY=your_key_here
```

## Design principles

1. **Simple over powerful** — smallest design that answers the current question.
2. **Text-first** — LLM-facing memory and policy context stay readable.
3. **Errors are data** — tool failures become tool messages, not loop crashes.
4. **Trace everything** — every model call, tool call, and context plan is recorded.
5. **Verify in disposable sandboxes** — patch and edit tools never touch your working tree.

## License

MIT — see [LICENSE](LICENSE).
