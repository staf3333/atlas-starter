import { View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Text } from "@/components/text";
import { Button, Eyebrow, ScreenHeader } from "@/components/ui";
import { useSession } from "@/lib/session";
import { space, useTheme } from "@/theme";

export function SignIn() {
  const t = useTheme();
  const { signIn, note } = useSession();
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.canvas, padding: space.lg, gap: space.lg }}>
      <ScreenHeader title="Atlas" />
      <View style={{ gap: space.sm }}>
        <Eyebrow>Personal OS</Eyebrow>
        <Text style={{ color: t.inkSecondary, fontSize: 15, lineHeight: 22 }}>{note ?? "Sign in to your Atlas server to continue."}</Text>
      </View>
      <Button label="Sign in" onPress={signIn} />
    </SafeAreaView>
  );
}
