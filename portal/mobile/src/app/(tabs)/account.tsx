import { useCallback, useEffect, useState } from "react";
import { Alert, Linking, StyleSheet, View } from "react-native";
import Constants from "expo-constants";
import { Text } from "@/components/text";
import { Button, Card, Chip, Eyebrow, Notice, Num, Screen, ScreenHeader, Section } from "@/components/ui";
import { ORIGIN } from "@/lib/config";
import { clearCaches } from "@/lib/maintenance";
import { ensurePermission, permissionStatus } from "@/lib/notify";
import { usePrivacy } from "@/lib/privacy";
import { useSession } from "@/lib/session";
import { tokenStore } from "@/lib/token-store";
import { useDrillsStore, useFinanceStore, useFocusStore, useLearnStore, useLifeStore } from "@/stores";
import { space, usePreference, useTheme } from "@/theme";
import { THEMES, type ThemePreference } from "@/theme/preference";

const LABEL: Record<ThemePreference, string> = { dark: "Dark", light: "Light", system: "System" };

function Row({ label, value }: { label: string; value: string }) {
  const t = useTheme();
  return (
    <View style={[s.row, { borderBottomColor: t.border }]}>
      <Text style={{ color: t.inkSecondary, fontSize: 15, flex: 1 }}>{label}</Text>
      <Num color={t.ink}>{value}</Num>
    </View>
  );
}

const daysUntil = (seconds: number) => Math.max(0, Math.ceil((seconds - Date.now() / 1000) / 86400));
const host = (() => { try { return new URL(ORIGIN).host; } catch { return ORIGIN; } })();

export default function Account() {
  const t = useTheme();
  const { preference, setPreference } = usePreference();
  const { hidden, toggle } = usePrivacy();
  const { signIn, signedOut, note } = useSession();
  const focus = useFocusStore(), life = useLifeStore(), drills = useDrillsStore(), learn = useLearnStore(), finance = useFinanceStore();

  const [expires, setExpires] = useState<number | null>(null);
  const [alerts, setAlerts] = useState<"granted" | "denied" | "undetermined" | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => { void tokenStore.expiresAt().then(setExpires); void permissionStatus().then(setAlerts).catch(() => setAlerts(null)); }, []);

  const pending = focus.timer.waiting + life.waiting + drills.waiting + learn.waiting;
  const refreshAll = useCallback(async () => {
    setSyncing(true); setMessage(null);
    await Promise.allSettled([focus.refresh(), life.refresh(), drills.refresh(), learn.refresh(), finance.refresh()]);
    setSyncing(false);
    setMessage("Everything refreshed.");
  }, [focus, life, drills, learn, finance]);

  const confirmClear = () => Alert.alert("Clear cached data?", "Saved copies of your data are removed and fetched again. Changes that haven't synced yet are kept.", [
    { text: "Cancel", style: "cancel" },
    { text: "Clear", style: "destructive", onPress: async () => { await clearCaches(); await refreshAll(); setMessage("Cache cleared and reloaded."); } }
  ]);

  const askAlerts = async () => { await ensurePermission().catch(() => false); setAlerts(await permissionStatus().catch(() => null)); };

  return (
    <Screen>
      <ScreenHeader title="Account" />
      {note && <Notice tone="bad">{note}</Notice>}
      {message && <Text mono style={{ color: t.inkMuted, fontSize: 12 }}>{message}</Text>}

      <Section title="Server">
        <Card>
          <Row label="Connected to" value={host} />
          <Row label="This device" value={expires ? `Paired · ${daysUntil(expires)} days left` : "Paired"} />
          <Text style={{ color: t.inkMuted, fontSize: 13 }}>Pairing gives this phone a 30-day token, kept in the iOS Keychain.</Text>
          <Button variant="secondary" label="Re-pair this device" onPress={signIn} />
          <Button variant="secondary" label="Sign out" onPress={async () => { await tokenStore.clear(); signedOut(); }} />
        </Card>
      </Section>

      <Section title="Appearance">
        <View style={s.chips}>{THEMES.map(choice => <Chip key={choice} label={LABEL[choice]} selected={preference === choice} onPress={() => setPreference(choice)} />)}</View>
        <Text style={{ color: t.inkMuted, fontSize: 13 }}>Dark Swiss Instrument and Swiss Daylight, the same two themes as the web app. System follows iOS.</Text>
      </Section>

      <Section title="Privacy">
        <Card>
          <Eyebrow>Hide amounts</Eyebrow>
          <Text style={{ color: t.inkSecondary, fontSize: 14 }}>Masks every money amount. Currently {hidden ? "hidden" : "shown"}.</Text>
          <Button variant="secondary" label={hidden ? "Show amounts" : "Hide amounts"} onPress={toggle} />
        </Card>
      </Section>

      <Section title="Notifications">
        <Card>
          <Row label="Timer alerts" value={alerts === "granted" ? "On" : alerts === "denied" ? "Off in iOS" : alerts === "undetermined" ? "Not asked yet" : "Unknown"} />
          <Text style={{ color: t.inkMuted, fontSize: 13 }}>A local alert tells you when a focus session or break ends, even with the app closed.</Text>
          {alerts === "undetermined" && <Button variant="secondary" label="Allow alerts" onPress={askAlerts} />}
          {alerts === "denied" && <Button variant="secondary" label="Open iOS Settings" onPress={() => void Linking.openSettings()} />}
        </Card>
      </Section>

      <Section title="Data and sync">
        <Card>
          <Row label="Waiting to sync" value={pending === 0 ? "Nothing" : `${pending} change${pending === 1 ? "" : "s"}`} />
          <Button variant="secondary" label={syncing ? "Refreshing…" : pending > 0 ? "Sync now" : "Refresh everything"} onPress={refreshAll} disabled={syncing} />
          <Button variant="secondary" label="Clear cached data" onPress={confirmClear} disabled={syncing} />
        </Card>
      </Section>

      <Section title="About">
        <Card>
          <Row label="App" value={`${Constants.expoConfig?.name ?? "Atlas"} ${Constants.expoConfig?.version ?? ""}`.trim()} />
          <Row label="Server" value={host} />
        </Card>
      </Section>
    </Screen>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 40, borderBottomWidth: StyleSheet.hairlineWidth },
  chips: { flexDirection: "row", gap: space.sm, flexWrap: "wrap" }
});
