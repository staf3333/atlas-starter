import { Stack } from "expo-router";
import { useTheme } from "@/theme";

// Opening /focus, /learn or /finance directly (a link, a notification) still puts Home underneath, so Back has somewhere to go.
export const unstable_settings = { initialRouteName: "index" };

export default function HomeStack() {
  const t = useTheme();
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: t.canvas } }} />;
}
