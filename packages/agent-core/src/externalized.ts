import { z } from "zod";
import { utf8SafePrefix } from "./utf8";
import { defineTool } from "./tool";
import { ok, err } from "./result";

export type ExternalizedStore = Map<string, string>;

export type ExternalizeDecision =
  | { kind: "inline"; content: string }
  | {
      kind: "externalized";
      refId: string;
      fullChars: number;
      previewChars: number;
      content: string;
    };

export type TurnState = {
  seenChars: number;
  exhausted: boolean;
};

export type TurnDecision = {
  decision: ExternalizeDecision;
  turnCapExceeded: boolean;
  cumulativeChars: number;
};

export function createStore(): ExternalizedStore {
  return new Map();
}

export function put(
  store: ExternalizedStore,
  refId: string,
  content: string,
): void {
  store.set(refId, content);
}

export function get(
  store: ExternalizedStore,
  refId: string,
): string | undefined {
  return store.get(refId);
}

export function createTurnState(): TurnState {
  return { seenChars: 0, exhausted: false };
}

export function refId(step: number, callIndex: number): string {
  return `ext-s${step}-c${callIndex}`;
}

const MARKER_PREFIX = "[externalized ref=";

export function marker(
  refId: string,
  fullChars: number,
  previewChars: number,
): string {
  return `[externalized ref=${refId} chars=${fullChars} preview_chars=${previewChars}]`;
}

export function parseMarker(content: string): string | undefined {
  for (const line of content.split("\n")) {
    if (!line.startsWith(MARKER_PREFIX)) continue;
    const rest = line.slice(MARKER_PREFIX.length);
    const ref = rest.split(" ")[0];
    if (ref && ref.length > 0) return ref;
  }
  return undefined;
}

const encoder = new TextEncoder();

function byteLength(s: string): number {
  return encoder.encode(s).length;
}

function previewBytes(s: string, limitBytes: number): string {
  return utf8SafePrefix(s, limitBytes);
}

export function maybeExternalize(options: {
  store: ExternalizedStore;
  step: number;
  callIndex: number;
  maxInlineChars: number;
  previewChars: number;
  content: string;
}): ExternalizeDecision {
  const { store, step, callIndex, maxInlineChars, previewChars, content } =
    options;
  const fullChars = byteLength(content);
  if (fullChars <= maxInlineChars) {
    return { kind: "inline", content };
  }
  const id = refId(step, callIndex);
  put(store, id, content);
  const preview = previewBytes(content, previewChars);
  const previewLen = byteLength(preview);
  const visible = `${preview}\n${marker(id, fullChars, previewLen)}`;
  return {
    kind: "externalized",
    refId: id,
    fullChars,
    previewChars: previewLen,
    content: visible,
  };
}

export function maybeExternalizeForTurn(options: {
  store: ExternalizedStore;
  turnState: TurnState;
  step: number;
  callIndex: number;
  maxInlineChars: number;
  maxTurnChars: number;
  previewChars: number;
  content: string;
}): TurnDecision {
  const {
    store,
    turnState,
    step,
    callIndex,
    maxInlineChars,
    maxTurnChars,
    previewChars,
    content,
  } = options;
  const fullChars = byteLength(content);
  const cumulativeChars = turnState.seenChars + fullChars;
  const turnCapExceeded =
    !turnState.exhausted && cumulativeChars > maxTurnChars;
  turnState.seenChars = cumulativeChars;
  if (turnCapExceeded) turnState.exhausted = true;
  const effectiveMaxInlineChars = turnState.exhausted ? 0 : maxInlineChars;
  const decision = maybeExternalize({
    store,
    step,
    callIndex,
    maxInlineChars: effectiveMaxInlineChars,
    previewChars,
    content,
  });
  return { decision, turnCapExceeded, cumulativeChars };
}

export const maxReadRefChars = 8000;

function renderRef(refId: string, full: string, requestedOffset: number): string {
  const total = byteLength(full);
  const req = Math.max(0, requestedOffset);
  const offset = req >= total ? req : byteLength(utf8SafePrefix(full, req));
  if (offset >= total) {
    return `read_ref: ref=${refId} offset ${requestedOffset} is past the end (${total} chars total).`;
  }
  const want = Math.min(maxReadRefChars, total - offset);
  const all = encoder.encode(full);
  const window = new TextDecoder().decode(all.subarray(offset, offset + want + 4));
  const slice = utf8SafePrefix(window, want);
  const sliceBytes = byteLength(slice);
  const last = offset + sliceBytes - 1;
  const complete = offset === 0 && last >= total - 1;
  const base = `read_ref: ref=${refId} chars ${offset}-${last} of ${total}; complete=${complete}`;
  const header = complete ? `${base}.` : `${base}; next_offset=${last + 1}.`;
  return `${header}\n${slice}`;
}

const readRefArgs = z.object({
  ref_id: z.string(),
  offset: z.number().int().optional(),
});

export function readRefTool(store: ExternalizedStore) {
  return defineTool({
    name: "read_ref",
    description:
      "Fetch a bounded slice of an externalized tool result by the ref id shown in a [externalized ref=...] marker. Read-only; the store exists only for this run.",
    readOnly: true,
    parallelSafe: true,
    parameters: readRefArgs,
    invoke({ ref_id, offset }) {
      const full = get(store, ref_id);
      if (full == null) {
        return err(
          `no such ref ${ref_id}; externalized content only exists within the same run`,
        );
      }
      return ok(renderRef(ref_id, full, offset ?? 0));
    },
  });
}
