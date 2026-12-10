"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { IoFlame } from "react-icons/io5";
import { getAccessToken } from "@/lib/api-client";
import { EVENT_TZ } from "@/lib/format";
import type { EventSummary } from "@/lib/event-types";

/** GET /boosts/mine — the organizer's TOP allowance this month and their recent lifts. */
export interface MyBoosts {
  tier: "STARTER" | "PRO" | null;
  limit: number;
  used: number;
  remaining: number;
  /** No plan and never lifted: the first lift is free (absent from an API that predates it). */
  firstFree?: boolean;
  resetsAt: string;
  boosts: { eventId: string; startsAt: string; endsAt: string; active: boolean; peopleSeen: number; peopleOpened: number }[];
  /** Bonus lifts for invited organizers (absent from an API that predates them). */
  bonus?: { invitedOrganizers: number; earned: number; used: number; left: number; toNext: number };
}

/** Lifts that can be used right now: what is left of the plan this month, the free first one and bonus lifts. */
export function liftsLeft(data: MyBoosts): number {
  return data.remaining + (data.firstFree ? 1 : 0) + (data.bonus?.left ?? 0);
}

type LiftableEvent = Pick<EventSummary, "id" | "title" | "startsAt"> & { status: string; visibility?: string };

function canLift(event: LiftableEvent): boolean {
  return event.status === "PUBLISHED" && (event.visibility ?? "PUBLIC") === "PUBLIC" && !!event.startsAt && new Date(event.startsAt).getTime() - Date.now() > HOUR_MS;
}

const BOOST_HOURS = 72;
const HOUR_MS = 3_600_000;

export function useMyBoosts(enabled: boolean): { data: MyBoosts | null; setData: (d: MyBoosts) => void } {
  const [data, setData] = useState<MyBoosts | null>(null);
  const load = useCallback(() => {
    const token = getAccessToken();
    if (!enabled || !token) return;
    void fetch("/api/v1/boosts/mine", { headers: { Authorization: `Bearer ${token}` } })
      .then((res) => (res.ok ? (res.json() as Promise<MyBoosts>) : null))
      .then((body) => body && setData(body))
      .catch(() => undefined);
  }, [enabled]);
  useEffect(load, [load]);
  return { data, setData };
}

function fill(text: string, values: Record<string, string | number>): string {
  return Object.entries(values).reduce((acc, [k, v]) => acc.split(`{${k}}`).join(String(v)), text);
}

function shortDateTime(iso: string | Date, locale: string): string {
  return new Date(iso).toLocaleString(locale === "uk" ? "uk-UA" : "en-GB", { timeZone: EVENT_TZ, day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
}

/** "2 дн 5 год" / "3 год 10 хв" / "12 хв". */
export function timeLeft(endsAt: string, t: (key: string) => string, now = Date.now()): string {
  const minutes = Math.max(1, Math.round((new Date(endsAt).getTime() - now) / 60_000));
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const mins = minutes % 60;
  if (days > 0) return [fill(t("boost.days"), { n: days }), hours > 0 ? fill(t("boost.hours"), { n: hours }) : ""].filter(Boolean).join(" ");
  if (hours > 0) return [fill(t("boost.hours"), { n: hours }), mins > 0 ? fill(t("boost.minutes"), { n: mins }) : ""].filter(Boolean).join(" ");
  return fill(t("boost.minutes"), { n: mins });
}

/** The line above "My events": lifts left this month, or where to get them. */
export function BoostQuota({ data, t }: { data: MyBoosts | null; t: (key: string) => string }) {
  if (!data) return null;
  const bonusLine = (data.bonus?.left ?? 0) > 0 && (
    <p className="mb-4 -mt-2 flex items-center gap-2 text-sm text-amber-700 dark:text-amber-300">
      <IoFlame className="h-4 w-4 shrink-0" aria-hidden="true" />
      {fill(t("boost.bonusLeft"), { n: data.bonus!.left })}
    </p>
  );
  if (data.firstFree) {
    return (
      <>
        <p className="mb-4 flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200">
          <IoFlame className="h-4 w-4 shrink-0" aria-hidden="true" />
          {t("boost.firstFree")}
        </p>
        {bonusLine}
      </>
    );
  }
  if (data.limit === 0) {
    if (bonusLine) return <div className="mt-4">{bonusLine}</div>;
    return (
      <p className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200">
        <IoFlame className="h-4 w-4 shrink-0" aria-hidden="true" />
        {t("boost.noPlan")}
        <Link href="/credits" className="font-semibold underline">
          {t("boost.seePlans")}
        </Link>
      </p>
    );
  }
  return (
    <>
      <p className="mb-4 flex items-center gap-2 text-sm text-muted">
        <IoFlame className="h-4 w-4 shrink-0 text-amber-500" aria-hidden="true" />
        {fill(t("boost.quota"), { left: data.remaining, limit: data.limit })}
      </p>
      {bonusLine}
    </>
  );
}

/** Under one event in "My events": its TOP status, or the "Підняти в ТОП" button when it can be lifted. */
export function BoostControl({
  event,
  data,
  onChange,
  t,
  locale,
  large = false,
}: {
  event: LiftableEvent;
  data: MyBoosts | null;
  onChange: (d: MyBoosts) => void;
  t: (key: string) => string;
  locale: string;
  large?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!data) return null;

  const boost = data.boosts.find((b) => b.eventId === event.id);
  if (boost?.active) {
    return (
      <div className="flex w-full flex-col text-xs">
        <span className="flex items-center gap-1 font-semibold text-amber-600 dark:text-amber-400">
          <IoFlame className="h-3.5 w-3.5" aria-hidden="true" />
          {fill(t("boost.inTop"), { time: timeLeft(boost.endsAt, t) })}
        </span>
        <span className="text-muted">{fill(t("boost.stats"), { seen: boost.peopleSeen, opened: boost.peopleOpened })}</span>
      </div>
    );
  }

  const startsAt = event.startsAt ? new Date(event.startsAt).getTime() : null;
  const liftable = canLift(event);
  const past = boost ? <span className="text-xs text-muted">{fill(t("boost.wasInTop"), { seen: boost.peopleSeen, opened: boost.peopleOpened })}</span> : null;
  if (!liftable) return past;

  async function lift() {
    setError(null);
    if (!data || (data.limit === 0 && liftsLeft(data) === 0)) {
      router.push("/credits");
      return;
    }
    if (liftsLeft(data) === 0) {
      setError(fill(t("boost.noneLeft"), { date: shortDateTime(data.resetsAt, locale) }));
      return;
    }
    const until = new Date(Math.min(Date.now() + BOOST_HOURS * HOUR_MS, startsAt!));
    const question = `${t("boost.confirmTitle")}\n\n${fill(t(data.firstFree ? "boost.confirmFree" : "boost.confirm"), { title: event.title, until: shortDateTime(until, locale), left: liftsLeft(data) - 1 })}`;
    if (!window.confirm(question)) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/boosts/${event.id}`, { method: "POST", headers: { Authorization: `Bearer ${getAccessToken() ?? ""}` } });
      if (res.ok) {
        onChange((await res.json()) as MyBoosts);
        return;
      }
      const code = ((await res.json().catch(() => null)) as { error?: { code?: string } } | null)?.error?.code;
      setError(code && t(`errors.${code}`) !== `errors.${code}` ? t(`errors.${code}`) : t("common.somethingWentWrong"));
    } catch {
      setError(t("common.somethingWentWrong"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex w-full flex-col gap-1">
      <button
        type="button"
        disabled={busy}
        onClick={() => void lift()}
        className={
          large
            ? "inline-flex w-full items-center justify-center gap-2 rounded-full bg-amber-400 px-5 py-3 text-sm font-extrabold text-amber-950 hover:bg-amber-300 disabled:opacity-60"
            : "inline-flex items-center gap-1.5 self-start rounded-md border border-amber-400 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-60 dark:bg-amber-950/40 dark:text-amber-200"
        }
      >
        <IoFlame className={large ? "h-4 w-4" : "h-3.5 w-3.5"} aria-hidden="true" />
        {t(data.firstFree ? "boost.liftFree" : "boost.lift")}
      </button>
      {past}
      {error && (
        <span role="alert" className="text-xs text-danger">
          {error}
        </span>
      )}
    </div>
  );
}

/** Right after publishing: the moment an organizer most wants the event seen, so the TOP is offered there and then. */
export function BoostOffer({ event, t, locale }: { event: LiftableEvent; t: (key: string) => string; locale: string }) {
  const { data, setData } = useMyBoosts(true);
  if (!data) return null;
  const lifted = data.boosts.some((b) => b.eventId === event.id && b.active);
  if (!lifted && !canLift(event)) return null;
  return (
    <div className="flex flex-col gap-2 rounded-[14px] border-2 border-amber-400 bg-surface p-4">
      {!lifted && (
        <>
          <p className="font-bold">{t("boost.offerTitle")}</p>
          <p className="text-sm text-muted">{t("boost.offerText")}</p>
          {data.firstFree && <p className="text-sm font-semibold">{t("boost.firstFree")}</p>}
          {!data.firstFree && data.limit === 0 && liftsLeft(data) === 0 && <p className="text-sm text-muted">{t("boost.noPlan")}</p>}
        </>
      )}
      <BoostControl event={event} data={data} onChange={setData} t={t} locale={locale} large />
    </div>
  );
}
