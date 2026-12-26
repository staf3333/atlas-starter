import { Tabs } from "expo-router";
import { uiFamily } from "@/theme/fonts";
import { useTheme } from "@/theme";

export default function TabsLayout() {
  const t = useTheme();
  return (
    <Tabs screenOptions={{
      headerShown: false, tabBarActiveTintColor: t.signal, tabBarInactiveTintColor: t.inkMuted,
      tabBarStyle: { backgroundColor: t.chrome, borderTopColor: t.border },
      tabBarLabelStyle: { fontSize: 13, fontFamily: uiFamily(600) }, tabBarIconStyle: { display: "none" }, sceneStyle: { backgroundColor: t.canvas }
    }}>
      <Tabs.Screen name="index" options={{ title: "Focus" }} />
      <Tabs.Screen name="life" options={{ title: "Life" }} />
      <Tabs.Screen name="drills" options={{ title: "Drills" }} />
      <Tabs.Screen name="learn" options={{ title: "Learn" }} />
      <Tabs.Screen name="finance" options={{ title: "Finance" }} />
      <Tabs.Screen name="settings" options={{ title: "Settings", href: null }} />
    </Tabs>
  );
}
