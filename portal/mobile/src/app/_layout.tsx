import { useEffect } from "react";
import { View } from "react-native";
import { Stack } from "expo-router";
import { useFonts } from "expo-font";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { PlusJakartaSans_400Regular, PlusJakartaSans_500Medium, PlusJakartaSans_600SemiBold, PlusJakartaSans_700Bold } from "@expo-google-fonts/plus-jakarta-sans";
import { JetBrainsMono_400Regular, JetBrainsMono_500Medium, JetBrainsMono_600SemiBold, JetBrainsMono_700Bold } from "@expo-google-fonts/jetbrains-mono";
import { SignIn } from "@/components/sign-in";
import { PrivacyProvider } from "@/lib/privacy";
import { SessionProvider, useSession } from "@/lib/session";
import { QuickProvider } from "@/components/quick/quick-provider";
import { AppData } from "@/stores";
import { ThemeProvider, useTheme } from "@/theme";

void SplashScreen.preventAutoHideAsync();

function Gate() {
  const { state, epoch } = useSession();
  const t = useTheme();
  if (state === "loading") return <View style={{ flex: 1, backgroundColor: t.canvas }} />;
  if (state === "signed-out") return <SignIn />;
  // A fresh epoch after (re)pairing remounts the tabs so every screen reloads with the new token.
  return <AppData key={epoch}><QuickProvider><Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: t.canvas } }} /></QuickProvider></AppData>;
}

function Shell() {
  const t = useTheme();
  const [fontsReady, fontError] = useFonts({
    PlusJakartaSans_400Regular, PlusJakartaSans_500Medium, PlusJakartaSans_600SemiBold, PlusJakartaSans_700Bold,
    JetBrainsMono_400Regular, JetBrainsMono_500Medium, JetBrainsMono_600SemiBold, JetBrainsMono_700Bold
  });
  // A font failure must never leave the app stuck on the splash; the system font is an acceptable fallback.
  const ready = fontsReady || fontError !== null;
  useEffect(() => { if (ready) void SplashScreen.hideAsync(); }, [ready]);
  if (!ready) return null;
  return (
    <>
      <StatusBar style={t.scheme === "dark" ? "light" : "dark"} />
      <SessionProvider>
        <PrivacyProvider><Gate /></PrivacyProvider>
      </SessionProvider>
    </>
  );
}

export default function Layout() {
  return <ThemeProvider><Shell /></ThemeProvider>;
}
