import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { API_URL, getAccessToken } from "../../lib/api-client";
import type { EventCard } from "../../lib/event-types";
import { radius, spacing, type Palette, useThemedStyles } from "../../lib/theme";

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

function canLift(event: EventCard): boolean {
  return event.status === "PUBLISHED" && (event.visibility ?? "PUBLIC") === "PUBLIC" && !!event.startsAt && new Date(event.startsAt).getTime() - Date.now() > HOUR_MS;
}

const BOOST_HOURS = 72;
const HOUR_MS = 3_600_000;
const GOLD = "#fbbf24";
const GOLD_TEXT = "#92400e";

export function useMyBoosts(): { data: MyBoosts | null; setData: (d: MyBoosts) => void; reload: () => Promise<void> } {
  const [data, setData] = useState<MyBoosts | null>(null);
  const reload = useCallback(async () => {
    const token = getAccessToken();
    if (!token) return;
    const res = await fetch(`${API_URL}/api/v1/boosts/mine`, { headers: { Authorization: `Bearer ${token}` } }).catch(() => null);
    if (res?.ok) setData((await res.json()) as MyBoosts);
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { data, setData, reload };
}

function fill(text: string, values: Record<string, string | number>): string {
  return Object.entries(values).reduce((acc, [k, v]) => acc.split(`{${k}}`).join(String(v)), text);
}

function shortDateTime(iso: string | Date): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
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

/** Above the organizer's own events: lifts left this month, or where to get them. */
export function BoostQuota({ data, t }: { data: MyBoosts | null; t: (key: string) => string }) {
  const { styles } = useThemedStyles(makeStyles);
  if (!data) return null;
  const bonusLine =
    (data.bonus?.left ?? 0) > 0 ? (
      <View style={styles.quota}>
        <Ionicons name="flame" size={16} color={GOLD} />
        <Text style={[styles.quotaText, { color: GOLD, fontWeight: "800" }]}>{fill(t("boost.bonusLeft"), { n: data.bonus!.left })}</Text>
      </View>
    ) : null;
  if (data.firstFree) {
    return (
      <View>
        <View style={styles.noPlan}>
          <Ionicons name="flame" size={16} color={GOLD} />
          <Text style={[styles.noPlanText, { fontWeight: "800" }]}>{t("boost.firstFree")}</Text>
        </View>
        {bonusLine}
      </View>
    );
  }
  if (data.limit === 0) {
    if (bonusLine) return bonusLine;
    return (
      <Pressable style={styles.noPlan} onPress={() => router.push("/subscription")}>
        <Ionicons name="flame" size={16} color={GOLD_TEXT} />
        <Text style={styles.noPlanText}>
          {t("boost.noPlan")} <Text style={{ textDecorationLine: "underline", fontWeight: "800" }}>{t("boost.seePlans")}</Text>
        </Text>
      </Pressable>
    );
  }
  return (
    <View>
      <View style={styles.quota}>
        <Ionicons name="flame" size={16} color={GOLD} />
        <Text style={styles.quotaText}>{fill(t("boost.quota"), { left: data.remaining, limit: data.limit })}</Text>
      </View>
      {bonusLine}
    </View>
  );
}

/** Under one of the organizer's events: its TOP status, or the "Підняти в ТОП" button when it can be lifted. */
export function BoostControl({ event, data, onChange, t, large = false }: { event: EventCard; data: MyBoosts | null; onChange: (d: MyBoosts) => void; t: (key: string) => string; large?: boolean }) {
  const { styles } = useThemedStyles(makeStyles);
  const [busy, setBusy] = useState(false);
  if (!data) return null;

  const boost = data.boosts.find((b) => b.eventId === event.id);
  if (boost?.active) {
    return (
      <View style={{ marginTop: 2 }}>
        <View style={styles.inline}>
          <Ionicons name="flame" size={13} color={GOLD} />
          <Text style={styles.inTop}>{fill(t("boost.inTop"), { time: timeLeft(boost.endsAt, t) })}</Text>
        </View>
        <Text style={styles.stats}>{fill(t("boost.stats"), { seen: boost.peopleSeen, opened: boost.peopleOpened })}</Text>
      </View>
    );
  }

  const startsAt = event.startsAt ? new Date(event.startsAt).getTime() : null;
  const liftable = canLift(event);
  const past = boost ? <Text style={styles.stats}>{fill(t("boost.wasInTop"), { seen: boost.peopleSeen, opened: boost.peopleOpened })}</Text> : null;
  if (!liftable) return past;

  async function send() {
    setBusy(true);
    try {
      const res = await fetch(`${API_URL}/api/v1/boosts/${event.id}`, { method: "POST", headers: { Authorization: `Bearer ${getAccessToken() ?? ""}` } });
      if (res.ok) {
        onChange((await res.json()) as MyBoosts);
        Alert.alert(t("boost.done"));
        return;
      }
      const code = ((await res.json().catch(() => null)) as { error?: { code?: string } } | null)?.error?.code;
      Alert.alert(code && t(`errors.${code}`) !== `errors.${code}` ? t(`errors.${code}`) : t("common.somethingWentWrong"));
    } catch {
      Alert.alert(t("common.somethingWentWrong"));
    } finally {
      setBusy(false);
    }
  }

  function lift() {
    if (!data || (data.limit === 0 && liftsLeft(data) === 0)) {
      router.push("/subscription");
      return;
    }
    if (liftsLeft(data) === 0) {
      Alert.alert(fill(t("boost.noneLeft"), { date: shortDateTime(data.resetsAt) }));
      return;
    }
    const until = new Date(Math.min(Date.now() + BOOST_HOURS * HOUR_MS, startsAt!));
    Alert.alert(t("boost.confirmTitle"), fill(t(data.firstFree ? "boost.confirmFree" : "boost.confirm"), { title: event.title, until: shortDateTime(until), left: liftsLeft(data) - 1 }), [
      { text: t("boost.cancel"), style: "cancel" },
      { text: t("boost.lift"), onPress: () => void send() },
    ]);
  }

  return (
    <View style={{ gap: 2 }}>
      <Pressable style={[styles.button, large && styles.buttonLarge]} onPress={lift} disabled={busy} hitSlop={6} accessibilityRole="button">
        {busy ? <ActivityIndicator size="small" color={GOLD_TEXT} /> : <Ionicons name="flame" size={large ? 18 : 14} color={GOLD_TEXT} />}
        <Text style={[styles.buttonText, large && styles.buttonTextLarge]}>{t(data.firstFree ? "boost.liftFree" : "boost.lift")}</Text>
      </Pressable>
      {past}
    </View>
  );
}

/** Right after publishing: the moment an organizer most wants the event seen, so the TOP is offered there and then. */
export function BoostOffer({ eventId, t }: { eventId: string; t: (key: string) => string }) {
  const { styles } = useThemedStyles(makeStyles);
  const { data, setData } = useMyBoosts();
  const [event, setEvent] = useState<EventCard | null>(null);
  useEffect(() => {
    void fetch(`${API_URL}/api/v1/events/${eventId}`, { headers: { Authorization: `Bearer ${getAccessToken() ?? ""}` } })
      .then((res) => (res.ok ? (res.json() as Promise<EventCard>) : null))
      .then((body) => body && setEvent(body))
      .catch(() => undefined);
  }, [eventId]);
  if (!data || !event) return null;
  const lifted = data.boosts.some((b) => b.eventId === event.id && b.active);
  if (!lifted && !canLift(event)) return null;
  return (
    <View style={styles.offer}>
      {!lifted && (
        <>
          <Text style={styles.offerTitle}>{t("boost.offerTitle")}</Text>
          <Text style={styles.offerText}>{t("boost.offerText")}</Text>
          {data.firstFree ? <Text style={styles.offerFree}>{t("boost.firstFree")}</Text> : null}
          {!data.firstFree && data.limit === 0 && liftsLeft(data) === 0 ? <Text style={styles.offerText}>{t("boost.noPlan")}</Text> : null}
        </>
      )}
      <BoostControl event={event} data={data} onChange={setData} t={t} large />
    </View>
  );
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    quota: { flexDirection: "row", alignItems: "center", gap: 6, paddingTop: spacing.sm, paddingBottom: spacing.xs },
    quotaText: { color: colors.muted, fontSize: 13 },
    noPlan: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: spacing.sm, padding: spacing.sm, borderRadius: radius.md, borderWidth: 1, borderColor: GOLD, backgroundColor: "rgba(251,191,36,0.12)" },
    noPlanText: { flex: 1, color: colors.foreground, fontSize: 13 },
    inline: { flexDirection: "row", alignItems: "center", gap: 4 },
    inTop: { color: GOLD, fontSize: 12, fontWeight: "800" },
    stats: { color: colors.muted, fontSize: 12 },
    button: { flexDirection: "row", alignItems: "center", gap: 5, alignSelf: "flex-start", marginTop: 4, borderWidth: 1, borderColor: GOLD, backgroundColor: "rgba(251,191,36,0.18)", borderRadius: radius.full, paddingHorizontal: 12, paddingVertical: 5 },
    buttonText: { color: colors.foreground, fontSize: 12, fontWeight: "800" },
    buttonLarge: { alignSelf: "stretch", justifyContent: "center", backgroundColor: GOLD, paddingVertical: 12 },
    buttonTextLarge: { color: "#451a03", fontSize: 15 },
    offer: { alignSelf: "stretch", gap: 6, padding: spacing.md, borderRadius: radius.md, borderWidth: 2, borderColor: GOLD },
    offerTitle: { color: colors.foreground, fontSize: 16, fontWeight: "800", textAlign: "center" },
    offerText: { color: colors.muted, fontSize: 13, textAlign: "center" },
    offerFree: { color: colors.foreground, fontSize: 14, fontWeight: "800", textAlign: "center" },
  });
