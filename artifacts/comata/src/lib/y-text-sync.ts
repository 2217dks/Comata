import * as Y from "yjs";

export type TextDiff = { from: number; to: number; insert: string };
export type TextDelta = Array<{ retain?: number; delete?: number; insert?: string | object }>;
export type AnchoredTextInput = {
  before: string;
  runs: Array<{ offset: number; length: number; client: number; clock: number }>;
  endRelative: Y.RelativePosition;
  headRelative: Y.RelativePosition;
};

export function anchorTextInput(text: Y.Text, before: string, head = text.length): AnchoredTextInput {
  const runs: AnchoredTextInput["runs"] = [];
  let offset = 0;
  // Read (never mutate) Yjs's exposed linked items to retain the identities of
  // this text's original characters. Coordinates alone cannot distinguish a
  // peer insertion inside a subsequently replaced selection.
  for (let item = text._start; item; item = item.right) {
    if (item.deleted || !item.countable) continue;
    runs.push({ offset, length: item.length, client: item.id.client, clock: item.id.clock });
    offset += item.length;
  }
  return {
    before, runs,
    endRelative: Y.createRelativePositionFromTypeIndex(text, text.length),
    headRelative: Y.createRelativePositionFromTypeIndex(text, head),
  };
}

export function resolveTextInput(text: Y.Text, before: AnchoredTextInput, after: string) {
  const diff = diffText(before.before, after);
  const run = before.runs.find((r) => diff.from >= r.offset && diff.from < r.offset + r.length);
  const relative = run ? Y.createRelativePositionFromJSON({
    type: before.endRelative.type, tname: before.endRelative.tname, assoc: 0,
    item: { client: run.client, clock: run.clock + diff.from - run.offset },
  }) : before.endRelative;
  const absolute = text.doc && Y.createAbsolutePositionFromRelativePosition(relative, text.doc);
  const from = absolute?.type === text ? absolute.index : clampTextOffset(diff.from, text.length);

  // Index the original deletion by CRDT clock intervals, not the live interval
  // between the selection endpoints. Remote items are absent from this index.
  const selected = new Map<number, Array<{ from: number; to: number }>>();
  for (const r of before.runs) {
    const start = Math.max(r.offset, diff.from);
    const end = Math.min(r.offset + r.length, diff.to);
    if (start >= end) continue;
    const ranges = selected.get(r.client) ?? [];
    ranges.push({ from: r.clock + start - r.offset, to: r.clock + end - r.offset });
    selected.set(r.client, ranges);
  }
  selected.forEach((ranges) => ranges.sort((a, b) => a.from - b.from));
  const deletes: Array<{ from: number; to: number }> = [];
  let offset = 0;
  for (let item = text._start; item; item = item.right) {
    if (item.deleted || !item.countable) continue;
    const ranges = selected.get(item.id.client);
    if (ranges) {
      let lo = 0;
      let hi = ranges.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (ranges[mid].to <= item.id.clock) lo = mid + 1;
        else hi = mid;
      }
      for (let i = lo; i < ranges.length && ranges[i].from < item.id.clock + item.length; i++) {
        const start = offset + Math.max(0, ranges[i].from - item.id.clock);
        const end = offset + Math.min(item.length, ranges[i].to - item.id.clock);
        if (start >= end) continue;
        const previous = deletes.at(-1);
        if (previous?.to === start) previous.to = end;
        else deletes.push({ from: start, to: end });
      }
    }
    offset += item.length;
  }
  return { from, insert: diff.insert, deletes };
}

/** The caller owns the local-origin Yjs transaction. Returns the local caret. */
export function applyAnchoredTextInput(text: Y.Text, before: AnchoredTextInput, after: string): number {
  if (before.before === after) {
    const head = text.doc && Y.createAbsolutePositionFromRelativePosition(before.headRelative, text.doc);
    return head?.type === text ? head.index : text.length;
  }
  const change = resolveTextInput(text, before, after);
  const insertion = Y.createRelativePositionFromTypeIndex(text, change.from);
  for (const range of [...change.deletes].reverse()) text.delete(range.from, range.to - range.from);
  const absolute = text.doc && Y.createAbsolutePositionFromRelativePosition(insertion, text.doc);
  const from = absolute?.type === text ? absolute.index : clampTextOffset(change.from, text.length);
  if (change.insert) text.insert(from, change.insert);
  return from + change.insert.length;
}

export function diffText(before: string, after: string): TextDiff {
  let from = 0;
  while (from < before.length && from < after.length && before[from] === after[from]) from++;
  const splitsSurrogate = (value: string, index: number) =>
    index > 0 && index < value.length &&
    value.charCodeAt(index - 1) >= 0xd800 && value.charCodeAt(index - 1) <= 0xdbff &&
    value.charCodeAt(index) >= 0xdc00 && value.charCodeAt(index) <= 0xdfff;
  if (splitsSurrogate(before, from) || splitsSurrogate(after, from)) from--;
  let suffix = 0;
  while (
    suffix < before.length - from &&
    suffix < after.length - from &&
    before[before.length - suffix - 1] === after[after.length - suffix - 1]
  ) suffix++;
  if (splitsSurrogate(before, before.length - suffix) || splitsSurrogate(after, after.length - suffix)) suffix--;
  return { from, to: before.length - suffix, insert: after.slice(from, after.length - suffix) };
}

export function applyTextDelta(before: string, delta: TextDelta): { value: string; selection: (position: number) => number } {
  let value = before;
  let index = 0;
  let selectionTransform = (position: number) => position;
  const transform = (position: number, at: number, removed: number, inserted: number) => {
    if (position < at) return position;
    if (position <= at + removed) return at + inserted;
    return position + inserted - removed;
  };

  for (const op of delta) {
    if (typeof op.retain === "number") {
      index += op.retain;
      continue;
    }
    if (typeof op.delete === "number") {
      value = value.slice(0, index) + value.slice(index + op.delete);
      const at = index;
      const removed = op.delete;
      const previousTransform = selectionTransform;
      selectionTransform = (position) => transform(previousTransform(position), at, removed, 0);
      continue;
    }
    if (typeof op.insert === "string") {
      value = value.slice(0, index) + op.insert + value.slice(index);
      const at = index;
      const inserted = op.insert.length;
      const previousTransform = selectionTransform;
      selectionTransform = (position) => transform(previousTransform(position), at, 0, inserted);
      index += inserted;
    }
  }
  return { value, selection: selectionTransform };
}

export function clampTextOffset(value: number, length: number): number {
  return Math.max(0, Math.min(length, value));
}
