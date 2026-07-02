import { expect, test } from "bun:test";
import { isRetryable, type ApiError } from "../src/api-error";
import { err, ok } from "../src/result";

test("ok stores value", () => {
  expect(ok(1)).toEqual({ ok: true, value: 1 });
});

test("err stores error", () => {
  expect(err("x")).toEqual({ ok: false, error: "x" });
});

test("isRetryable true for rate_limit, server_error, network", () => {
  const retry: ApiError[] = [
    { kind: "rate_limit", message: "rl" },
    { kind: "server_error", status: 500, message: "se" },
    { kind: "network", message: "net" },
  ];
  for (const e of retry) expect(isRetryable(e)).toBe(true);
});

test("isRetryable false for auth, bad_request, decode", () => {
  const no: ApiError[] = [
    { kind: "auth", message: "a" },
    { kind: "bad_request", message: "b" },
    { kind: "decode", message: "d", bodyExcerpt: "" },
  ];
  for (const e of no) expect(isRetryable(e)).toBe(false);
});
