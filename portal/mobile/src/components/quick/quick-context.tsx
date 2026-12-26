import { createContext, useContext } from "react";
import { Pressable, StyleSheet } from "react-native";
import { SymbolView } from "expo-symbols";
import { useTheme } from "@/theme";

export type Quick = { open: () => void; close: () => void };
export const QuickContext = createContext<Quick | null>(null);

export const useQuick = () => useContext(QuickContext);

/** The search button in a screen header. It renders nothing where the app's data isn't mounted (the sign-in screen). */
export function QuickButton() {
  const t = useTheme();
  const quick = useQuick();
  if (!quick) return null;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="Search and quick actions" onPress={quick.open}
      style={[s.button, { backgroundColor: t.surfaceInput, borderColor: t.border }]}>
      <SymbolView name="magnifyingglass" tintColor={t.inkSecondary} size={16} resizeMode="scaleAspectFit" />
    </Pressable>
  );
}

const s = StyleSheet.create({ button: { minHeight: 34, minWidth: 34, borderRadius: 4, borderWidth: 1, alignItems: "center", justifyContent: "center" } });
