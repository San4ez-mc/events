import { useState } from "react";
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { API_URL, getAccessToken } from "../../lib/api-client";
import { radius, spacing, type Palette, useThemedStyles } from "../../lib/theme";

/**
 * "Поділитися планами": fetches the person's "Мої плани" story picture (their next events + their invitation link) and
 * opens the share sheet with it (Instagram, Telegram...).
 */
export function SharePlansButton({ t }: { t: (key: string) => string }) {
  const { colors, styles } = useThemedStyles(makeStyles);
  const [busy, setBusy] = useState(false);

  async function run() {
    setBusy(true);
    try {
      const res = await fetch(`${API_URL}/api/v1/plans/image`, { headers: { Authorization: `Bearer ${getAccessToken() ?? ""}` } });
      if (!res.ok) {
        const code = ((await res.json().catch(() => null)) as { error?: { code?: string } } | null)?.error?.code;
        Alert.alert(code && t(`errors.${code}`) !== `errors.${code}` ? t(`errors.${code}`) : t("common.somethingWentWrong"));
        return;
      }
      const file = new File(Paths.cache, `kiro-plans-${Date.now()}.jpg`);
      file.write(new Uint8Array(await res.arrayBuffer()));
      if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(file.uri, { mimeType: "image/jpeg", dialogTitle: t("plans.share") });
    } catch {
      Alert.alert(t("common.somethingWentWrong"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.box}>
      <Pressable style={styles.button} onPress={() => void run()} disabled={busy} accessibilityRole="button">
        {busy ? <ActivityIndicator size="small" color={colors.white} /> : <Ionicons name="images-outline" size={18} color={colors.white} />}
        <Text style={styles.buttonText}>{t("plans.share")}</Text>
      </Pressable>
      <Text style={styles.hint}>{t("plans.hint")}</Text>
    </View>
  );
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    box: { gap: 6, paddingTop: spacing.sm, paddingBottom: spacing.xs },
    button: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, backgroundColor: colors.accentFrom, borderRadius: radius.full, paddingVertical: 11 },
    buttonText: { color: colors.white, fontSize: 15, fontWeight: "800" },
    hint: { color: colors.muted, fontSize: 12, textAlign: "center" },
  });
