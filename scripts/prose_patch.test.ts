// Locks the edit_mode prose-patch safety surface (run: bun test scripts/prose_patch.test.ts).
// Subprocess-tests the real CLI so exit codes (the apply-layer contract) are exercised.
import { test, expect } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const TOOL = "scripts/prose_patch.ts";
const FIX = "scripts/prose_patch.fixtures";
const ANCHOR = "要被替换的目标段";
const run = (args: string[]) => spawnSync("bun", [TOOL, ...args], { encoding: "utf8" });
const tmp = (n: string) => join(tmpdir(), `prose_patch_test_${n}`);
const assemble = (out: string, meta: string) =>
  run(["assemble", "--article", `${FIX}/article.md`, "--anchor", ANCHOR, "--out", out, "--meta", meta]);

test("assemble wraps exactly one marker pair", () => {
  const out = tmp("req.md");
  expect(assemble(out, `${FIX}/meta.ok.md`).status).toBe(0);
  const req = readFileSync(out, "utf8");
  expect(req.split("〖TARGET〗").length - 1).toBe(1);
  expect(req.split("〖/TARGET〗").length - 1).toBe(1);
});

test("assemble rejects a --meta that smuggles in literal markers", () => {
  const out = tmp("req_bad.md");
  if (existsSync(out)) rmSync(out);
  expect(assemble(out, `${FIX}/meta.with_markers.md`).status).toBe(2); // rejected, not silently merged
});

test("apply does a single-span replace (neighbors preserved, old gone)", () => {
  const req = tmp("req.md");
  assemble(req, `${FIX}/meta.ok.md`);
  const out = tmp("patched.md");
  if (existsSync(out)) rmSync(out);
  const r = run(["apply", "--request", req, "--patch", `${FIX}/patch.ok.md`, "--article", `${FIX}/article.md`, "--out", out]);
  expect(r.status).toBe(0);
  const patched = readFileSync(out, "utf8");
  expect(patched).toContain("更有画面");   // replacement landed
  expect(patched).toContain("第一段");      // neighbor preserved
  expect(patched).toContain("第三段");      // neighbor preserved
  expect(patched).not.toContain(ANCHOR);    // old span gone
});

test("apply no-ops on NEED_EXPAND and writes nothing (exit 3)", () => {
  const req = tmp("req.md");
  assemble(req, `${FIX}/meta.ok.md`);
  const out = tmp("ne.md");
  if (existsSync(out)) rmSync(out);
  const r = run(["apply", "--request", req, "--patch", `${FIX}/patch.needexpand.md`, "--article", `${FIX}/article.md`, "--out", out]);
  expect(r.status).toBe(3);
  expect(existsSync(out)).toBe(false);
});

test("apply rejects a request carrying multiple marker pairs (exit 2, nothing written)", () => {
  const out = tmp("multi.md");
  if (existsSync(out)) rmSync(out);
  const r = run(["apply", "--request", `${FIX}/request.two_pairs.md`, "--patch", `${FIX}/patch.ok.md`, "--article", `${FIX}/article.md`, "--out", out]);
  expect(r.status).toBe(2);
  expect(existsSync(out)).toBe(false);
});

test("apply --receipt records local edit facts + points to gate (not_run)", () => {
  const req = tmp("req.md");
  assemble(req, `${FIX}/meta.ok.md`);
  const out = tmp("patched.md");
  const rc = tmp("receipt.json");
  if (existsSync(rc)) rmSync(rc);
  const r = run(["apply", "--request", req, "--patch", `${FIX}/patch.ok.md`, "--article", `${FIX}/article.md`, "--out", out, "--receipt", rc]);
  expect(r.status).toBe(0);
  const rec = JSON.parse(readFileSync(rc, "utf8"));
  expect(rec.apply_status).toBe("applied");
  expect(rec.need_expand).toBe(false);
  expect(rec.len_before).toBeGreaterThan(0);
  expect(rec.len_after).toBeGreaterThan(0);
  expect(rec.intent.length).toBeGreaterThan(0);       // pulled from the request
  expect(rec.gate.verdict).toBe("not_run");           // cites the gate, doesn't run it
  expect(rec.human_spot_check.status).toBe("pending");
  expect(rec.target_preview).toContain("要被替换");    // span preview (renamed from target_anchor)
  expect(rec.target_anchor).toBeUndefined();
});

test("apply --receipt on NEED_EXPAND records need_expand (still exit 3, no output)", () => {
  const req = tmp("req.md");
  assemble(req, `${FIX}/meta.ok.md`);
  const out = tmp("ne2.md");
  const rc = tmp("receipt_ne.json");
  if (existsSync(out)) rmSync(out);
  if (existsSync(rc)) rmSync(rc);
  const r = run(["apply", "--request", req, "--patch", `${FIX}/patch.needexpand.md`, "--article", `${FIX}/article.md`, "--out", out, "--receipt", rc]);
  expect(r.status).toBe(3);
  expect(existsSync(out)).toBe(false);
  const rec = JSON.parse(readFileSync(rc, "utf8"));
  expect(rec.apply_status).toBe("need_expand");
  expect(rec.need_expand).toBe(true);
  expect(rec.output).toBe(null);
});

test("malformed request is rejected before NEED_EXPAND — no receipt for an invalid request", () => {
  const out = tmp("ne_bad.md");
  const rc = tmp("receipt_bad.json");
  if (existsSync(out)) rmSync(out);
  if (existsSync(rc)) rmSync(rc);
  // two-pair request + a NEED_EXPAND patch + --receipt: marker validation must fire first
  const r = run(["apply", "--request", `${FIX}/request.two_pairs.md`, "--patch", `${FIX}/patch.needexpand.md`, "--article", `${FIX}/article.md`, "--out", out, "--receipt", rc]);
  expect(r.status).toBe(2);            // request invalid -> hard error, not a need_expand exit 3
  expect(existsSync(rc)).toBe(false);  // no auditable receipt describes an invalid request
  expect(existsSync(out)).toBe(false);
});
