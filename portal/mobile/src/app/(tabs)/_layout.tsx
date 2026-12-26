import { Tabs } from "expo-router";
import { useTheme } from "@/lib/theme";

export default function TabsLayout() {
  const t = useTheme();
  return (
    <Tabs screenOptions={{
      headerShown: false, tabBarActiveTintColor: t.accent, tabBarInactiveTintColor: t.muted,
      tabBarStyle: { backgroundColor: t.bg, borderTopColor: t.line }, tabBarLabelStyle: { fontSize: 14 }, tabBarIconStyle: { display: "none" }
    }}>
      <Tabs.Screen name="index" options={{ title: "Focus" }} />
      <Tabs.Screen name="life" options={{ title: "Life" }} />
      <Tabs.Screen name="drills" options={{ title: "Drills" }} />
      <Tabs.Screen name="learn" options={{ title: "Learn" }} />
      <Tabs.Screen name="finance" options={{ title: "Finance" }} />
    </Tabs>
  );
}
