const KYIV = new Intl.DateTimeFormat("en-US", {
  timeZone: "Europe/Kyiv",
  hourCycle: "h23",
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "numeric",
  second: "numeric",
});

/** Kyiv wall-clock fields of an instant (independent of the machine's own time zone). */
function kyivParts(at: Date): { year: number; month: number; day: number; hour: number; minute: number; second: number } {
  const get = (type: string) => Number(KYIV.formatToParts(at).find((p) => p.type === type)?.value);
  return { year: get("year"), month: get("month"), day: get("day"), hour: get("hour"), minute: get("minute"), second: get("second") };
}

/** How far Kyiv is ahead of UTC at that instant, in ms (2 h in winter, 3 h in summer). */
function kyivOffsetMs(at: Date): number {
  const p = kyivParts(at);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(at.getTime() / 1000) * 1000;
}

/** The instant when Kyiv clocks show 00:00 on the 1st of that month (month is 1-based, may be 13). */
function kyivMonthStart(year: number, month: number): Date {
  const wall = Date.UTC(year, month - 1, 1);
  const first = new Date(wall - kyivOffsetMs(new Date(wall)));
  // The offset at the true instant can differ from the guess's by an hour only around a clock change; one more pass settles it.
  return new Date(wall - kyivOffsetMs(first));
}

/** 00:00 on the 1st of the current month in Kyiv, as an instant (boost allowances reset then). */
export function startOfKyivMonth(now: Date): Date {
  const p = kyivParts(now);
  return kyivMonthStart(p.year, p.month);
}

/** 00:00 on the 1st of next month in Kyiv. */
export function startOfNextKyivMonth(now: Date): Date {
  const p = kyivParts(now);
  return kyivMonthStart(p.year, p.month + 1);
}
