import { useRef } from "react";
import { Animated, Dimensions, Image, PanResponder, Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { EventCard } from "../../lib/event-types";
import { useTranslations } from "../../lib/locale-context";
import { formatPriceLabel, formatShortDateTime } from "../../lib/format";
import { radius, spacing, type Palette, useThemedStyles } from "../../lib/theme";

const SCREEN_WIDTH = Dimensions.get("window").width;
// A swipe counts after ~14% of the screen width, or as soon as it is a quick flick (velocity in px/ms),
// so a light, short gesture is enough. (It used to need ~28% of the width.)
const SWIPE_THRESHOLD = SCREEN_WIDTH * 0.14;
const FLICK_VELOCITY = 0.3;
// Covers often carry their own lettering, so the text sits on its own near-black panel and the picture fades into it.
// The fade is stacked thin strips (no gradient library in the app).
const SHADE = 0.86;
const FADE_STEPS = Array.from({ length: 24 }, (_, i) => Number((SHADE * ((i + 1) / 25) ** 1.3).toFixed(3)));

/**
 * UX §65/§66 — swipe left => PASS, swipe right (or tap) => OPEN. Full-bleed card
 * on core RN `Animated` + `PanResponder`. The responder is created once, so it
 * reads `isTop`/callbacks through refs — otherwise a card that started
 * underneath the stack would keep its stale `isTop = false` and never swipe.
 */
export function SwipeCard({
  event,
  onPass,
  onOpen,
  isTop,
  bottomInset,
}: {
  event: EventCard;
  onPass: () => void;
  onOpen: () => void;
  isTop: boolean;
  bottomInset: number;
}) {
  const { colors, styles } = useThemedStyles(makeStyles);
  const { t, locale } = useTranslations();
  const pan = useRef(new Animated.ValueXY()).current;

  const isTopRef = useRef(isTop);
  const onPassRef = useRef(onPass);
  const onOpenRef = useRef(onOpen);
  isTopRef.current = isTop;
  onPassRef.current = onPass;
  onOpenRef.current = onOpen;

  const rotate = pan.x.interpolate({ inputRange: [-SCREEN_WIDTH, 0, SCREEN_WIDTH], outputRange: ["-10deg", "0deg", "10deg"] });
  const passOpacity = pan.x.interpolate({ inputRange: [-SWIPE_THRESHOLD, 0], outputRange: [1, 0], extrapolate: "clamp" });
  const openOpacity = pan.x.interpolate({ inputRange: [0, SWIPE_THRESHOLD], outputRange: [0, 1], extrapolate: "clamp" });

  const panResponder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) => isTopRef.current && Math.abs(g.dx) > 5 && Math.abs(g.dx) > Math.abs(g.dy),
      // Take over from the inner Pressable early, so the card follows the finger from the first few pixels.
      onMoveShouldSetPanResponderCapture: (_, g) => isTopRef.current && Math.abs(g.dx) > 5 && Math.abs(g.dx) > Math.abs(g.dy) * 1.2,
      onPanResponderMove: Animated.event([null, { dx: pan.x, dy: pan.y }], { useNativeDriver: false }),
      onPanResponderRelease: (_, g) => {
        if (g.dx > SWIPE_THRESHOLD || g.vx > FLICK_VELOCITY) {
          Animated.timing(pan, { toValue: { x: SCREEN_WIDTH * 1.5, y: g.dy }, duration: 140, useNativeDriver: false }).start(() =>
            onOpenRef.current(),
          );
          return;
        }
        if (g.dx < -SWIPE_THRESHOLD || g.vx < -FLICK_VELOCITY) {
          Animated.timing(pan, { toValue: { x: -SCREEN_WIDTH * 1.5, y: g.dy }, duration: 140, useNativeDriver: false }).start(() =>
            onPassRef.current(),
          );
          return;
        }
        Animated.spring(pan, { toValue: { x: 0, y: 0 }, useNativeDriver: false }).start();
      },
      onPanResponderTerminate: () => {
        Animated.spring(pan, { toValue: { x: 0, y: 0 }, useNativeDriver: false }).start();
      },
    }),
  ).current;

  const cover = event.media[0];
  const place = [event.city?.nameUk, event.district?.nameUk].filter(Boolean).join(", ");
  const isFree = event.priceType !== "PAID";
  const social = event.social;
  const goingLabel =
    event.registrationMode === "EXTERNAL"
      ? (social?.registeredCount ?? 0) > 0
        ? String(social?.registeredCount)
        : "∞"
      : event.capacity
        ? `${social?.registeredCount ?? 0} / ${event.capacity}`
        : String(social?.registeredCount ?? 0);

  return (
    <Animated.View
      {...(isTop ? panResponder.panHandlers : {})}
      style={[styles.card, event.isTop && styles.cardTop, isTop && { transform: [...pan.getTranslateTransform(), { rotate }] }]}
    >
      <Pressable style={StyleSheet.absoluteFill} onPress={() => onOpenRef.current()} disabled={!isTop}>
        {cover ? (
          <Image source={{ uri: cover.displayUrl }} style={StyleSheet.absoluteFill} resizeMode="cover" />
        ) : (
          <View style={[StyleSheet.absoluteFill, styles.placeholder]}>
            <View style={[styles.blob, styles.blobFrom]} />
            <View style={[styles.blob, styles.blobTo]} />
            <View style={styles.placeholderBadge}>
              <Ionicons name="calendar" size={44} color={colors.white} />
            </View>
          </View>
        )}

        <View style={styles.topShade} pointerEvents="none" />

        <View style={styles.infoWrap} pointerEvents="none">
          {FADE_STEPS.map((alpha) => (
            <View key={alpha} style={{ height: 4, backgroundColor: `rgba(0,0,0,${alpha})` }} />
          ))}
          <View style={[styles.info, { paddingBottom: bottomInset }]}>
          <View style={styles.chips}>
            {event.isTop && (
              <View style={[styles.chip, styles.chipTop]}>
                <Ionicons name="flame" size={13} color="#451a03" />
                <Text style={[styles.chipText, { color: "#451a03" }]}>{t("boost.badge")}</Text>
              </View>
            )}
            {event.isTest && (
              <View style={[styles.chip, styles.chipTest]}>
                <Text style={styles.chipText}>{t("events.testBadge")}</Text>
              </View>
            )}
            {event.category && (
              <View style={styles.chip}>
                <Text style={styles.chipText}>{locale === "uk" ? event.category.nameUk : event.category.nameEn}</Text>
              </View>
            )}
            <View style={[styles.chip, isFree ? styles.chipFree : styles.chipPaid]}>
              <Text style={[styles.chipText, !isFree && { color: "#111" }]}>
                {formatPriceLabel(event, t)}
              </Text>
            </View>
          </View>
          <Text style={styles.title} numberOfLines={3}>
            {event.title}
          </Text>
          {event.startsAt && (
            <View style={styles.metaRow}>
              <Ionicons name="calendar-outline" size={16} color="rgba(255,255,255,0.75)" />
              <Text style={styles.meta}>{formatShortDateTime(event.startsAt)}</Text>
            </View>
          )}
          {event.format === "OFFLINE" && place ? (
            <View style={styles.metaRow}>
              <Ionicons name="location-outline" size={16} color="rgba(255,255,255,0.75)" />
              <Text style={styles.meta}>{place}</Text>
            </View>
          ) : null}
          {event.format === "ONLINE" && (
            <View style={styles.metaRow}>
              <Ionicons name="videocam-outline" size={16} color="rgba(255,255,255,0.75)" />
              <Text style={styles.meta}>{t("events.wizard.formatOnline")}</Text>
            </View>
          )}
          {event.description ? (
            <Text style={styles.description} numberOfLines={2}>
              {event.description}
            </Text>
          ) : null}
          {social && (
            <View style={styles.socialRow}>
              <View style={styles.metaRow}>
                <Ionicons name="people" size={16} color="rgba(255,255,255,0.8)" />
                <Text style={styles.going}>
                  {goingLabel} <Text style={styles.goingLabel}>{t("discover.participants")}</Text>
                </Text>
              </View>
              <View style={styles.avatars}>
                {social.attendeePreviews.map((p, i) => (
                  <View key={p.id} style={[styles.avatarWrap, i > 0 && { marginLeft: -8 }]}>
                    {p.avatarUrl ? (
                      <Image source={{ uri: p.avatarUrl }} style={styles.avatar} />
                    ) : (
                      <View style={[styles.avatar, styles.avatarFallback]}>
                        <Text style={styles.avatarInitial}>{(p.name ?? "?").slice(0, 1).toUpperCase()}</Text>
                      </View>
                    )}
                  </View>
                ))}
                {social.registeredCount > social.attendeePreviews.length && (
                  <View style={[styles.avatar, styles.avatarMore, social.attendeePreviews.length > 0 && { marginLeft: -8 }]}>
                    <Text style={styles.avatarInitial}>+{social.registeredCount - social.attendeePreviews.length}</Text>
                  </View>
                )}
              </View>
              {social.friendsGoingCount > 0 && (
                <View style={styles.friendsChip}>
                  <Ionicons name="people-circle" size={14} color={colors.white} />
                  <Text style={styles.friendsText}>
                    {social.friendsGoingCount} {t("discover.going")}
                  </Text>
                </View>
              )}
              {social.organizerRating.average !== null && (
                <View style={styles.metaRow}>
                  <Ionicons name="star" size={14} color="#fcd34d" />
                  <Text style={styles.rating}>{social.organizerRating.average.toFixed(1)}</Text>
                </View>
              )}
            </View>
          )}
          </View>
        </View>

        {isTop && (
          <>
            <Animated.View style={[styles.stamp, styles.stampPass, { opacity: passOpacity }]} pointerEvents="none">
              <Text style={[styles.stampText, { color: "#f43f5e" }]}>{t("discover.pass")}</Text>
            </Animated.View>
            <Animated.View style={[styles.stamp, styles.stampOpen, { opacity: openOpacity }]} pointerEvents="none">
              <Text style={[styles.stampText, { color: "#34d399" }]}>{t("discover.open")}</Text>
            </Animated.View>
          </>
        )}
      </Pressable>
    </Animated.View>
  );
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  card: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: colors.surface, overflow: "hidden" },
  placeholder: { backgroundColor: colors.background, alignItems: "center", justifyContent: "center", overflow: "hidden" },
  blob: { position: "absolute", width: 320, height: 320, borderRadius: 160, opacity: 0.5 },
  blobFrom: { top: -100, left: -110, backgroundColor: colors.accentFrom },
  blobTo: { bottom: -120, right: -100, backgroundColor: colors.accentTo },
  placeholderBadge: { width: 96, height: 96, borderRadius: 48, backgroundColor: "rgba(255,255,255,0.16)", alignItems: "center", justifyContent: "center" },
  topShade: { position: "absolute", top: 0, left: 0, right: 0, height: 140, backgroundColor: "rgba(0,0,0,0.35)" },
  infoWrap: { position: "absolute", left: 0, right: 0, bottom: 0 },
  info: { paddingHorizontal: spacing.lg, paddingTop: 4, gap: 6, backgroundColor: `rgba(0,0,0,${SHADE})` },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, marginBottom: 4 },
  // TOP ("Підняти в ТОП"): a gold frame round the card and a gold first chip.
  cardTop: { borderWidth: 3, borderColor: "#fbbf24" },
  chipTop: { backgroundColor: "#fbbf24", flexDirection: "row", alignItems: "center", gap: 4 },
  chip: { backgroundColor: "rgba(255,255,255,0.18)", borderRadius: radius.full, paddingHorizontal: 12, paddingVertical: 4 },
  chipFree: { backgroundColor: "rgba(16,185,129,0.9)" },
  chipTest: { backgroundColor: "rgba(239,68,68,0.92)" },
  chipPaid: { backgroundColor: "rgba(255,255,255,0.92)" },
  chipText: { color: colors.white, fontSize: 12, fontWeight: "700" },
  title: { color: colors.white, fontSize: 28, fontWeight: "800", lineHeight: 33 },
  metaRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  meta: { color: "rgba(255,255,255,0.9)", fontSize: 15 },
  description: { color: "rgba(255,255,255,0.75)", fontSize: 14, lineHeight: 19, marginTop: 2 },
  socialRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 12, marginTop: 4 },
  going: { color: colors.white, fontSize: 14, fontWeight: "700" },
  goingLabel: { color: "rgba(255,255,255,0.7)", fontWeight: "400" },
  avatars: { flexDirection: "row", alignItems: "center" },
  avatarWrap: {},
  avatar: { width: 26, height: 26, borderRadius: 13, borderWidth: 2, borderColor: "rgba(0,0,0,0.45)" },
  avatarFallback: { backgroundColor: colors.accentFrom, alignItems: "center", justifyContent: "center" },
  avatarMore: { backgroundColor: "rgba(255,255,255,0.25)", alignItems: "center", justifyContent: "center", minWidth: 26, paddingHorizontal: 4 },
  avatarInitial: { color: colors.white, fontSize: 10, fontWeight: "700" },
  friendsChip: { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: "rgba(255,255,255,0.18)", borderRadius: radius.full, paddingHorizontal: 10, paddingVertical: 3 },
  friendsText: { color: colors.white, fontSize: 12, fontWeight: "700" },
  rating: { color: "#fcd34d", fontSize: 13, fontWeight: "700" },
  stamp: { position: "absolute", top: 110, borderWidth: 4, borderRadius: radius.md, paddingHorizontal: 12, paddingVertical: 4 },
  stampPass: { left: spacing.lg, borderColor: "#f43f5e", transform: [{ rotate: "-12deg" }] },
  stampOpen: { right: spacing.lg, borderColor: "#34d399", transform: [{ rotate: "12deg" }] },
  stampText: { fontSize: 24, fontWeight: "800", textTransform: "uppercase" },
});
