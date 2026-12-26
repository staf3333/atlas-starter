import { ActivityIndicator, View } from "react-native";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SignIn } from "@/components/sign-in";
import { PrivacyProvider } from "@/lib/privacy";
import { SessionProvider, useSession } from "@/lib/session";
import { useTheme } from "@/lib/theme";

function Gate() {
  const { state, epoch } = useSession();
  const t = useTheme();
  if (state === "loading") return <View style={{ flex: 1, backgroundColor: t.bg, justifyContent: "center" }}><ActivityIndicator color={t.accent} /></View>;
  if (state === "signed-out") return <SignIn />;
  // A fresh epoch after (re)pairing remounts the tabs so every screen reloads with the new token.
  return <Stack key={epoch} screenOptions={{ headerShown: false }} />;
}

export default function Layout() {
  return (
    <SessionProvider>
      <StatusBar style="auto" />
      <PrivacyProvider><Gate /></PrivacyProvider>
    </SessionProvider>
  );
}
