import type { ColorValue } from "react-native";
import { Tabs } from "expo-router";
import { localDateKey, peopleCounts } from "atlas-life/analytics";
import { useLifeStore } from "@/stores";
import { SymbolView, type SFSymbol } from "expo-symbols";
import { uiFamily } from "@/theme/fonts";
import { useTheme } from "@/theme";

const ICONS: Record<string, SFSymbol> = { "(home)": "house", drills: "rectangle.stack", life: "leaf", account: "person.crop.circle" };

const icon = (name: string) =>
  function TabIcon({ color, size }: { color: ColorValue; size: number }) {
    return <SymbolView name={ICONS[name]} tintColor={color} size={size} resizeMode="scaleAspectFit" />;
  };

export default function TabsLayout() {
  const t = useTheme();
  const { view } = useLifeStore();
  // The Life tab carries the number of overdue follow-ups, the same count the People view shows.
  const overdue = view ? peopleCounts(view.people, localDateKey()).overdue : 0;
  return (
    <Tabs screenOptions={{
      headerShown: false, tabBarActiveTintColor: t.signal, tabBarInactiveTintColor: t.inkMuted,
      tabBarStyle: { backgroundColor: t.chrome, borderTopColor: t.border },
      tabBarLabelStyle: { fontSize: 11, fontFamily: uiFamily(600) }, sceneStyle: { backgroundColor: t.canvas }
    }}>
      <Tabs.Screen name="(home)" options={{ title: "Home", tabBarIcon: icon("(home)") }} />
      <Tabs.Screen name="drills" options={{ title: "Drills", tabBarIcon: icon("drills") }} />
      <Tabs.Screen name="life" options={{ title: "Life", tabBarIcon: icon("life"), tabBarBadge: overdue > 0 ? overdue : undefined, tabBarBadgeStyle: { backgroundColor: t.signal, color: "#fff", fontSize: 11 } }} />
      <Tabs.Screen name="account" options={{ title: "Account", tabBarIcon: icon("account") }} />
    </Tabs>
  );
}
