import { execa } from "execa";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { ok } from "./result";
import { defineTool, type AgentTool } from "./tool";

export type CheckPatchProfile = "runtest" | "build";

export type CheckPatchResult = {
  ok: boolean;
  profile: string;
  stages: Array<[string, boolean]>;
  firstFailedStage?: string;
  errorExcerpt: string;
  elapsedMs: number;
};

export type MutationResult = {
  mutationStages: Array<[string, boolean]>;
  mutationFailedStage?: string;
  mutationError: string;
};

let counter = 0;

export function profileOfString(s: string): CheckPatchProfile | null {
  if (s === "runtest") return "runtest";
  if (s === "build") return "build";
  return null;
}

function profileName(profile: CheckPatchProfile): string {
  return profile;
}

function verifyCmd(profile: CheckPatchProfile): string {
  return profile === "runtest" ? "bun test" : "bunx tsc --noEmit";
}

function excerpt(n: number, s: string): string {
  if (s.length <= n) return s;
  return s.slice(0, n) + "\n…(truncated)";
}

async function capture(
  cwd: string,
  cmd: string,
): Promise<{ code: number; out: string }> {
  const result = await execa("sh", ["-c", `cd ${shellQuote(cwd)} && ${cmd} 2>&1`], {
    reject: false,
    all: true,
  });
  return { code: result.exitCode ?? -1, out: result.all ?? "" };
}

function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

export function mutationOk(
  stages: Array<[string, boolean]>,
): MutationResult {
  return { mutationStages: stages, mutationError: "" };
}

export function mutationFailed(options: {
  stage: string;
  error: string;
}): MutationResult {
  return {
    mutationStages: [[options.stage, false]],
    mutationFailedStage: options.stage,
    mutationError: options.error,
  };
}

function finish(options: {
  profile: CheckPatchProfile;
  stages: Array<[string, boolean]>;
  failed?: string;
  err: string;
  t0: number;
}): CheckPatchResult {
  return {
    ok: options.failed == null,
    profile: profileName(options.profile),
    stages: options.stages,
    firstFailedStage: options.failed,
    errorExcerpt: excerpt(1200, options.err),
    elapsedMs: Math.floor(performance.now() - options.t0),
  };
}

export async function inWorktree(options: {
  baseRoot: string;
  profile: CheckPatchProfile;
  mutate: (options: { sandbox: string }) => MutationResult | Promise<MutationResult>;
}): Promise<CheckPatchResult> {
  const t0 = performance.now();
  counter += 1;
  const sandbox = `/tmp/my_agent_check_patch/wt_${process.pid}_${counter}`;

  await capture(options.baseRoot, "mkdir -p /tmp/my_agent_check_patch");
  const wt = await capture(
    options.baseRoot,
    `git worktree add --detach ${shellQuote(sandbox)} HEAD`,
  );
  if (wt.code !== 0) {
    return finish({
      profile: options.profile,
      stages: [["worktree", false]],
      failed: "worktree",
      err: wt.out,
      t0,
    });
  }

  const cleanup = async () => {
    await capture(
      options.baseRoot,
      `git worktree remove --force ${shellQuote(sandbox)}`,
    );
  };

  try {
    let mutation: MutationResult;
    try {
      mutation = await options.mutate({ sandbox });
    } catch (e) {
      mutation = mutationFailed({
        stage: "mutation",
        error: `mutation_exception: ${e instanceof Error ? e.message : String(e)}`,
      });
    }

    if (mutation.mutationFailedStage != null) {
      return finish({
        profile: options.profile,
        stages: mutation.mutationStages,
        failed: mutation.mutationFailedStage,
        err: mutation.mutationError,
        t0,
      });
    }

    const stage = profileName(options.profile);
    const build = await capture(sandbox, verifyCmd(options.profile));
    if (build.code !== 0) {
      return finish({
        profile: options.profile,
        stages: [...mutation.mutationStages, [stage, false]],
        failed: stage,
        err: build.out,
        t0,
      });
    }

    return finish({
      profile: options.profile,
      stages: [...mutation.mutationStages, [stage, true]],
      err: "",
      t0,
    });
  } finally {
    await cleanup();
  }
}

export async function run(options: {
  baseRoot: string;
  diff: string;
  profile: CheckPatchProfile;
}): Promise<CheckPatchResult> {
  return inWorktree({
    baseRoot: options.baseRoot,
    profile: options.profile,
    mutate: async ({ sandbox }) => {
      const patchFile = `${sandbox}.diff`;
      try {
        fs.writeFileSync(patchFile, options.diff, "utf8");
        const q = shellQuote(patchFile);
        const applyCheck = await capture(
          sandbox,
          `git apply --check --recount ${q}`,
        );
        if (applyCheck.code !== 0) {
          return mutationFailed({
            stage: "apply_check",
            error: applyCheck.out,
          });
        }
        const apply = await capture(sandbox, `git apply --recount ${q}`);
        if (apply.code !== 0) {
          return {
            mutationStages: [
              ["apply_check", true],
              ["apply", false],
            ],
            mutationFailedStage: "apply",
            mutationError: apply.out,
          };
        }
        return mutationOk([
          ["apply_check", true],
          ["apply", true],
        ]);
      } finally {
        if (fs.existsSync(patchFile)) fs.unlinkSync(patchFile);
      }
    },
  });
}

export function resultToJson(result: CheckPatchResult): Record<string, unknown> {
  return {
    ok: result.ok,
    profile: result.profile,
    stages: result.stages.map(([stage, okStage]) => ({
      stage,
      ok: okStage,
    })),
    first_failed_stage: result.firstFailedStage ?? null,
    error_excerpt: result.errorExcerpt,
    elapsed_ms: result.elapsedMs,
  };
}

const checkPatchParams = z
  .object({
    diff: z.string(),
    profile: z.enum(["runtest", "build"]).optional(),
  })
  .strict();

export function checkPatchTool(options: { baseRoot: string }): AgentTool {
  const { baseRoot } = options;
  return defineTool({
    name: "check_patch",
    description:
      "Validate your proposed unified diff against a clean throwaway worktree (git apply + bun test by default). Returns structured truth: which stage passed or failed (apply_check / apply / runtest|build) and an error excerpt. Truth only — it does NOT modify the repository.",
    readOnly: true,
    parameters: checkPatchParams,
    invoke: async (args) => {
      const profile = args.profile ?? "runtest";
      const result = await run({ baseRoot, diff: args.diff, profile });
      return ok(JSON.stringify(resultToJson(result)));
    },
  });
}
