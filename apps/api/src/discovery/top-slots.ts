import { createHash } from "node:crypto";
import { decodeScoredCursor, sliceAfterScoredCursor } from "../common/utils/scored-cursor";

/**
 * The discovery feed is two ranked streams served together: TOP events ("Підняти в ТОП") take every `every`-th card
 * while there are any, ordinary events fill the rest (and the TOP slots once TOP runs out). `offset` says which card of
 * each group is the TOP one (0 = 1st, 4th, 7th...; 2 = 3rd, 6th, 9th...). Each stream keeps its own score/id position in the cursor, plus how many cards were served so far, so the slot
 * pattern carries across pages and a card swiped away (PASS) between pages shifts nothing.
 */
export interface FeedCursor {
  now: number;
  served: number;
  top: { score: number; id: string } | null;
  rest: { score: number; id: string } | null;
}

const PREFIX = "f2.";

export function encodeFeedCursor(cursor: FeedCursor): string {
  const body = { n: cursor.now, s: cursor.served, t: cursor.top ? [cursor.top.score, cursor.top.id] : null, r: cursor.rest ? [cursor.rest.score, cursor.rest.id] : null };
  return PREFIX + Buffer.from(JSON.stringify(body), "utf8").toString("base64url");
}

export function decodeFeedCursor(raw: string): FeedCursor | null {
  if (raw.startsWith(PREFIX)) {
    try {
      const body = JSON.parse(Buffer.from(raw.slice(PREFIX.length), "base64url").toString("utf8")) as { n: unknown; s: unknown; t: unknown; r: unknown };
      const pos = (v: unknown) => (Array.isArray(v) && typeof v[0] === "number" && typeof v[1] === "string" ? { score: v[0], id: v[1] } : null);
      if (typeof body.n !== "number" || typeof body.s !== "number") return null;
      return { now: body.n, served: body.s, top: pos(body.t), rest: pos(body.r) };
    } catch {
      return null;
    }
  }
  // A cursor minted before TOP existed (score:now:id): carry on with the ordinary stream.
  const old = decodeScoredCursor(raw);
  return old ? { now: old.now ?? Date.now(), served: 0, top: null, rest: { score: old.score, id: old.id } } : null;
}

/** Both lists sorted score DESC, id ASC. */
export function takeFeedPage<T extends { id: string; score: number }>(
  tops: T[],
  rest: T[],
  cursor: FeedCursor | null,
  limit: number,
  every: number,
  offset = 0,
): { page: (T & { isTop: boolean })[]; hasMore: boolean; served: number; top: FeedCursor["top"]; rest: FeedCursor["rest"] } {
  const t = sliceAfterScoredCursor(tops, cursor?.top ? { ...cursor.top, now: null } : null);
  const r = sliceAfterScoredCursor(rest, cursor?.rest ? { ...cursor.rest, now: null } : null);
  const served = cursor?.served ?? 0;
  let lastTop = cursor?.top ?? null;
  let lastRest = cursor?.rest ?? null;
  let ti = 0;
  let ri = 0;
  const page: (T & { isTop: boolean })[] = [];
  while (page.length < limit && (ti < t.length || ri < r.length)) {
    const topSlot = (served + page.length) % every === offset;
    if (ti < t.length && (topSlot || ri >= r.length)) {
      const item = t[ti++]!;
      page.push({ ...item, isTop: true });
      lastTop = { score: item.score, id: item.id };
    } else {
      const item = r[ri++]!;
      page.push({ ...item, isTop: false });
      lastRest = { score: item.score, id: item.id };
    }
  }
  return { page, hasMore: ti < t.length || ri < r.length, served: served + page.length, top: lastTop, rest: lastRest };
}

/**
 * A 0..1 number that looks random but is the same for the same event and visit, so the pages of one visit agree with each
 * other while the next visit deals the cards afresh.
 */
export function visitRandom(id: string, visit: string): number {
  return createHash("sha1").update(`${visit}:${id}`).digest().readUInt32BE(0) / 0x100000000;
}
