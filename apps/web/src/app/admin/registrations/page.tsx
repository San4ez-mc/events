"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useTranslations } from "@/lib/locale-context";
import { formatDateTime } from "@/lib/format";
import { getAccessToken } from "@/lib/api-client";
import { Button } from "@/components/ui/button";

interface AdminRegistration {
  id: string;
  status: string;
  createdAt: string;
  user: { id: string; name: string | null; nickname: string | null; email: string | null };
  event: { id: string; title: string; slug: string; startsAt: string | null };
}

interface Page {
  items: AdminRegistration[];
  total: number;
  nextCursor: string | null;
}

const FILTERS = ["active", "cancelled", "all"] as const;

/** Who registered for which event, newest first, with the means to cancel a registration. */
export default function AdminRegistrationsPage() {
  const { t, locale } = useTranslations();
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("active");
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState<Page | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState(false);

  // Wait for a pause in typing before asking the server.
  useEffect(() => {
    const timer = setTimeout(() => setQ(search.trim()), 350);
    return () => clearTimeout(timer);
  }, [search]);

  const fetchPage = useCallback(
    async (cursor?: string): Promise<Page | null> => {
      const params = new URLSearchParams({ filter, ...(q ? { q } : {}), ...(cursor ? { cursor } : {}) });
      const res = await fetch(`/api/v1/admin/registrations?${params}`, { headers: { Authorization: `Bearer ${getAccessToken() ?? ""}` } }).catch(() => null);
      setError(!res?.ok);
      return res?.ok ? ((await res.json()) as Page) : null;
    },
    [filter, q],
  );

  useEffect(() => {
    let stale = false;
    queueMicrotask(() => {
      void fetchPage().then((body) => {
        if (!stale && body) setPage(body);
      });
    });
    return () => {
      stale = true;
    };
  }, [fetchPage]);

  async function showMore() {
    if (!page?.nextCursor) return;
    const next = await fetchPage(page.nextCursor);
    if (next) setPage({ ...next, items: [...page.items, ...next.items] });
  }

  async function cancel(r: AdminRegistration) {
    const name = r.user.name ?? r.user.nickname ?? r.user.email ?? "";
    if (!window.confirm(t("admin.registrations.confirm").replace("{name}", name).replace("{title}", r.event.title))) return;
    setBusy(r.id);
    const res = await fetch(`/api/v1/admin/registrations/${r.id}/cancel`, { method: "PATCH", headers: { Authorization: `Bearer ${getAccessToken() ?? ""}` } }).catch(() => null);
    setBusy(null);
    if (!res?.ok) {
      setError(true);
      return;
    }
    const body = await fetchPage();
    if (body) setPage(body);
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-10">
      <h1 className="mb-4 text-2xl font-bold">{t("admin.registrations.title")}</h1>
      <input
        type="search"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder={t("admin.registrations.search")}
        aria-label={t("admin.registrations.search")}
        className="mb-3 w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm"
      />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {FILTERS.map((f) => (
          <button
            key={f}
            type="button"
            onClick={() => {
              setPage(null);
              setFilter(f);
            }}
            className={`rounded-full px-4 py-1.5 text-sm ${filter === f ? "accent-gradient text-white" : "border border-border hover:bg-surface"}`}
          >
            {t(`admin.registrations.${f}`)}
          </button>
        ))}
        {page && <span className="ml-auto text-sm text-muted">{t("admin.registrations.total").replace("{n}", String(page.total))}</span>}
      </div>
      {error && <p className="mb-3 text-sm text-danger">{t("common.somethingWentWrong")}</p>}
      {page === null && !error && <p className="text-muted">{t("common.loading")}</p>}
      {page?.items.length === 0 && <p className="text-muted">{t("common.empty")}</p>}
      <ul className="flex flex-col gap-3">
        {page?.items.map((r) => {
          const gone = r.status === "CANCELLED" || r.status === "REJECTED";
          return (
            <li key={r.id} className="rounded-2xl border border-border p-4 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Link href={`/admin/users/${r.user.id}`} className="font-semibold underline-offset-2 hover:underline">
                  {r.user.name ?? r.user.nickname ?? r.user.email}
                </Link>
                <span className={`rounded-full bg-surface px-2.5 py-1 text-xs font-bold ${gone ? "text-muted" : ""}`}>{t(`admin.registrations.status.${r.status}`)}</span>
              </div>
              {r.user.email && <p className="text-xs text-muted">{r.user.email}</p>}
              <Link href={`/events/${r.event.slug}`} className="mt-1 block text-[var(--accent-from)] underline-offset-2 hover:underline">
                {r.event.title}
              </Link>
              <p className="text-xs text-muted">
                {r.event.startsAt && `${t("admin.registrations.eventDate").replace("{date}", formatDateTime(r.event.startsAt, locale))} · `}
                {t("admin.registrations.registered").replace("{date}", formatDateTime(r.createdAt, locale))}
              </p>
              {!gone && (
                <div className="mt-3">
                  <Button variant="secondary" loading={busy === r.id} onClick={() => void cancel(r)}>
                    {t("admin.registrations.cancel")}
                  </Button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {page?.nextCursor && (
        <div className="mt-4 flex justify-center">
          <Button variant="secondary" onClick={() => void showMore()}>
            {t("admin.registrations.more")}
          </Button>
        </div>
      )}
    </div>
  );
}
