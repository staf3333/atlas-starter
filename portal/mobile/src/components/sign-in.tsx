import { StyleSheet, Text } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Button } from "@/components/ui";
import { useSession } from "@/lib/session";
import { useTheme } from "@/lib/theme";

export function SignIn() {
  const t = useTheme();
  const { signIn, note } = useSession();
  return (
    <SafeAreaView style={[s.screen, { backgroundColor: t.bg }]}>
      <Text style={[s.title, { color: t.fg }]}>Atlas</Text>
      <Text style={{ color: t.muted, fontSize: 16 }}>{note ?? "Sign in to your Atlas server to continue."}</Text>
      <Button label="Sign in" onPress={signIn} />
    </SafeAreaView>
  );
}

const s = StyleSheet.create({ screen: { flex: 1, padding: 16, gap: 12 }, title: { fontSize: 28, fontWeight: "700" } });
