import { useCallback, useEffect, useState } from "react";
import { Alert, Pressable, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { API_URL, getAccessToken } from "../../lib/api-client";
import { useTranslations } from "../../lib/locale-context";
import { formatShortDateTime } from "../../lib/format";
import { Button } from "../ui/Button";
import { TextField } from "../ui/TextField";
import { AdminLoader } from "./AdminLoader";
import { radius, spacing, type Palette, useThemedStyles } from "../../lib/theme";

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
export function RegistrationsPanel({ refreshKey }: { refreshKey: number }) {
  const { colors, styles } = useThemedStyles(makeStyles);
  const { t } = useTranslations();
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("active");
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState<Page | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  // Wait for a pause in typing before asking the server.
  useEffect(() => {
    const timer = setTimeout(() => setQ(search.trim()), 350);
    return () => clearTimeout(timer);
  }, [search]);

  const fetchPage = useCallback(
    async (cursor?: string): Promise<Page | null> => {
      const query = [`filter=${filter}`, q ? `q=${encodeURIComponent(q)}` : "", cursor ? `cursor=${cursor}` : ""].filter(Boolean).join("&");
      const res = await fetch(`${API_URL}/api/v1/admin/registrations?${query}`, { headers: { Authorization: `Bearer ${getAccessToken() ?? ""}` } }).catch(() => null);
      return res?.ok ? ((await res.json()) as Page) : null;
    },
    [filter, q],
  );

  useEffect(() => {
    let stale = false;
    void fetchPage().then((body) => {
      if (!stale) setPage(body ?? { items: [], total: 0, nextCursor: null });
    });
    return () => {
      stale = true;
    };
  }, [fetchPage, refreshKey]);

  async function showMore() {
    if (!page?.nextCursor) return;
    const next = await fetchPage(page.nextCursor);
    if (next) setPage({ ...next, items: [...page.items, ...next.items] });
  }

  async function send(id: string) {
    setBusy(id);
    try {
      const res = await fetch(`${API_URL}/api/v1/admin/registrations/${id}/cancel`, { method: "PATCH", headers: { Authorization: `Bearer ${getAccessToken() ?? ""}` } }).catch(() => null);
      if (!res?.ok) return Alert.alert(t("common.somethingWentWrong"));
      const body = await fetchPage();
      if (body) setPage(body);
    } finally {
      setBusy(null);
    }
  }

  function confirmCancel(r: AdminRegistration) {
    const name = r.user.name ?? r.user.nickname ?? r.user.email ?? "";
    Alert.alert(t("admin.registrations.cancel"), t("admin.registrations.confirm").replace("{name}", name).replace("{title}", r.event.title), [
      { text: t("admin.registrations.back"), style: "cancel" },
      { text: t("admin.registrations.cancel"), style: "destructive", onPress: () => void send(r.id) },
    ]);
  }

  return (
    <View style={{ gap: spacing.md }}>
      <TextField label="" value={search} onChangeText={setSearch} placeholder={t("admin.registrations.search")} autoCapitalize="none" />
      <View style={styles.pillRow}>
        {FILTERS.map((f) => (
          <Pressable
            key={f}
            onPress={() => {
              setPage(null);
              setFilter(f);
            }}
            style={[styles.pill, filter === f && styles.pillOn]}
          >
            <Text style={[styles.pillText, filter === f && { color: colors.white }]}>{t(`admin.registrations.${f}`)}</Text>
          </Pressable>
        ))}
      </View>
      {page === null && <AdminLoader />}
      {page && <Text style={styles.muted}>{t("admin.registrations.total").replace("{n}", String(page.total))}</Text>}
      {page?.items.map((r) => {
        const gone = r.status === "CANCELLED" || r.status === "REJECTED";
        return (
          <View key={r.id} style={styles.card}>
            <Text style={styles.title}>{r.user.name ?? r.user.nickname ?? r.user.email}</Text>
            {r.user.email ? <Text style={styles.muted}>{r.user.email}</Text> : null}
            <Pressable onPress={() => router.push(`/event/${r.event.slug}`)} hitSlop={6}>
              <Text style={styles.event}>{r.event.title}</Text>
            </Pressable>
            {r.event.startsAt ? <Text style={styles.muted}>{t("admin.registrations.eventDate").replace("{date}", formatShortDateTime(r.event.startsAt))}</Text> : null}
            <Text style={styles.muted}>{t("admin.registrations.registered").replace("{date}", formatShortDateTime(r.createdAt))}</Text>
            <Text style={styles.status}>{t(`admin.registrations.status.${r.status}`)}</Text>
            {!gone && <Button title={t("admin.registrations.cancel")} variant="danger" loading={busy === r.id} onPress={() => confirmCancel(r)} style={styles.small} />}
          </View>
        );
      })}
      {page?.nextCursor ? <Button title={t("admin.registrations.more")} variant="secondary" onPress={() => void showMore()} /> : null}
    </View>
  );
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    pillRow: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs },
    pill: { paddingHorizontal: spacing.md, paddingVertical: spacing.xs, borderRadius: radius.full, borderWidth: 1, borderColor: colors.border },
    pillOn: { backgroundColor: colors.accentFrom, borderColor: "transparent" },
    pillText: { color: colors.foreground, fontSize: 11, fontWeight: "600", lineHeight: 16 },
    card: { backgroundColor: colors.surface, borderRadius: radius.lg, padding: spacing.md, gap: spacing.xs },
    title: { color: colors.foreground, fontSize: 14, fontWeight: "700" },
    event: { color: colors.accentFrom, fontSize: 14, fontWeight: "700" },
    muted: { color: colors.muted, fontSize: 12 },
    status: { color: colors.foreground, fontSize: 12, fontWeight: "700" },
    small: { minHeight: 38, paddingHorizontal: spacing.lg },
  });
