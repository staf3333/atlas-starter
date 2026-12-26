import { Pressable, StyleSheet } from "react-native";
import { Text } from "@/components/text";
import { usePrivacy } from "@/lib/privacy";
import { useTheme } from "@/theme";

/** The "Hide amounts" switch in a screen header (the web's P key). Orange while amounts are hidden. */
export function HideToggle() {
  const t = useTheme();
  const { hidden, toggle } = usePrivacy();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={hidden ? "Show amounts" : "Hide amounts"} accessibilityState={{ selected: hidden }} onPress={toggle}
      style={[s.button, { backgroundColor: hidden ? t.signalSoft : t.surfaceInput, borderColor: hidden ? t.signalBorder : t.border }]}>
      <Text style={{ color: hidden ? t.accent : t.inkSecondary, fontSize: 12, fontWeight: "600" }}>{hidden ? "Hidden" : "Hide"}</Text>
    </Pressable>
  );
}

const s = StyleSheet.create({ button: { minHeight: 34, paddingHorizontal: 11, borderRadius: 4, borderWidth: 1, alignItems: "center", justifyContent: "center" } });
