import { View } from "react-native";
import { Text } from "@/components/text";
import { Button, Card, Chip, Eyebrow, Screen, ScreenHeader, Section } from "@/components/ui";
import { usePrivacy } from "@/lib/privacy";
import { useSession } from "@/lib/session";
import { tokenStore } from "@/lib/token-store";
import { space, usePreference, useTheme } from "@/theme";
import { THEMES, type ThemePreference } from "@/theme/preference";

const LABEL: Record<ThemePreference, string> = { dark: "Dark", light: "Light", system: "System" };

export default function Settings() {
  const t = useTheme();
  const { preference, setPreference } = usePreference();
  const { hidden, toggle } = usePrivacy();
  const { signIn, signedOut } = useSession();
  return (
    <Screen>
      <ScreenHeader title="Settings" />
      <Section title="Appearance">
        <View style={{ flexDirection: "row", gap: space.sm, flexWrap: "wrap" }}>
          {THEMES.map(choice => <Chip key={choice} label={LABEL[choice]} selected={preference === choice} onPress={() => setPreference(choice)} />)}
        </View>
        <Text style={{ color: t.inkMuted, fontSize: 13 }}>Dark Swiss Instrument and Swiss Daylight, the same two themes as the web app. System follows iOS.</Text>
      </Section>
      <Section title="Privacy">
        <Card>
          <Eyebrow>Hide amounts</Eyebrow>
          <Text style={{ color: t.inkSecondary, fontSize: 14 }}>Masks every money amount in Finance. Currently {hidden ? "hidden" : "shown"}.</Text>
          <Button variant="secondary" label={hidden ? "Show amounts" : "Hide amounts"} onPress={toggle} />
        </Card>
      </Section>
      <Section title="This device">
        <Card>
          <Text style={{ color: t.inkSecondary, fontSize: 14 }}>Pairing gives this phone a 30-day token, kept in the iOS Keychain.</Text>
          <Button variant="secondary" label="Re-pair this device" onPress={signIn} />
          <Button variant="secondary" label="Sign out" onPress={async () => { await tokenStore.clear(); signedOut(); }} />
        </Card>
      </Section>
    </Screen>
  );
}
