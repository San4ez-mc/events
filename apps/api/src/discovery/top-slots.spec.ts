import { decodeFeedCursor, encodeFeedCursor, takeFeedPage, visitRandom, type FeedCursor } from "./top-slots";
import { encodeScoredCursor } from "../common/utils/scored-cursor";
import { startOfKyivMonth, startOfNextKyivMonth } from "../boosts/kyiv-month";

const items = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i}`, score: 100 - i }));

/** Reads the whole feed page by page, like the app does. */
function readAll(tops: { id: string; score: number }[], rest: { id: string; score: number }[], limit: number, offset = 0) {
  const seen: string[] = [];
  let cursor: FeedCursor | null = null;
  for (let guard = 0; guard < 50; guard++) {
    const page = takeFeedPage(tops, rest, cursor, limit, 3, offset);
    seen.push(...page.page.map((p) => (p.isTop ? `T:${p.id}` : p.id)));
    if (!page.hasMore) break;
    cursor = decodeFeedCursor(encodeFeedCursor({ now: 1, served: page.served, top: page.top, rest: page.rest }));
  }
  return seen;
}

describe("TOP slots in the feed", () => {
  it("puts a TOP event at every third card and then carries on with the ordinary ones", () => {
    expect(readAll(items("t", 2), items("r", 5), 20)).toEqual(["T:t0", "r0", "r1", "T:t1", "r2", "r3", "r4"]);
  });

  it("can put the TOP card second or third in each group, on every page alike", () => {
    expect(readAll(items("t", 2), items("r", 5), 20, 1)).toEqual(["r0", "T:t0", "r1", "r2", "T:t1", "r3", "r4"]);
    expect(readAll(items("t", 2), items("r", 5), 2, 2)).toEqual(["r0", "r1", "T:t0", "r2", "r3", "T:t1", "r4"]);
  });

  it("deals differently on each visit but the same within one", () => {
    const ids = Array.from({ length: 20 }, (_, i) => `event-${i}`);
    const order = (visit: string) => [...ids].sort((a, b) => visitRandom(b, visit) - visitRandom(a, visit));
    expect(order("1000")).toEqual(order("1000"));
    // Visits a millisecond apart still give unrelated orders, and many different cards get to be first.
    const firsts = new Set(Array.from({ length: 60 }, (_, i) => order(String(1_796_900_000_000 + i))[0]));
    expect(firsts.size).toBeGreaterThan(10);
  });

  it("keeps the same pattern across pages", () => {
    expect(readAll(items("t", 3), items("r", 6), 2)).toEqual(readAll(items("t", 3), items("r", 6), 20));
  });

  it("fills the rest with TOP events when the ordinary ones run out", () => {
    expect(readAll(items("t", 3), items("r", 1), 20)).toEqual(["T:t0", "r0", "T:t1", "T:t2"]);
  });

  it("without TOP events the feed is the ordinary ranking", () => {
    expect(readAll([], items("r", 4), 3)).toEqual(["r0", "r1", "r2", "r3"]);
  });

  it("a card swiped away between pages does not repeat or skip others", () => {
    const tops = items("t", 2);
    const rest = items("r", 6);
    const first = takeFeedPage(tops, rest, null, 3, 3); // T:t0 r0 r1
    const next = takeFeedPage(tops, rest.filter((r) => r.id !== "r1"), { now: 1, served: first.served, top: first.top, rest: first.rest }, 10, 3);
    expect(next.page.map((p) => p.id)).toEqual(["t1", "r2", "r3", "r4", "r5"]);
  });

  it("still reads a cursor minted before TOP existed", () => {
    const cursor = decodeFeedCursor(encodeScoredCursor(42, "r1", 123));
    expect(cursor).toEqual({ now: 123, served: 0, top: null, rest: { score: 42, id: "r1" } });
    expect(decodeFeedCursor("garbage")).toBeNull();
  });
});

describe("Kyiv month", () => {
  it("starts at 00:00 Kyiv time on the 1st", () => {
    // 2026-12-01 00:30 Kyiv = 2026-11-30 22:30 UTC (winter, UTC+2)
    expect(startOfKyivMonth(new Date("2026-11-30T22:30:00Z")).toISOString()).toBe("2026-11-30T22:00:00.000Z");
    expect(startOfKyivMonth(new Date("2026-11-30T21:30:00Z")).toISOString()).toBe("2026-10-31T22:00:00.000Z");
    // Summer, UTC+3
    expect(startOfKyivMonth(new Date("2026-07-15T12:00:00Z")).toISOString()).toBe("2026-06-30T21:00:00.000Z");
    expect(startOfNextKyivMonth(new Date("2026-12-07T12:00:00Z")).toISOString()).toBe("2026-12-31T22:00:00.000Z");
  });
});
