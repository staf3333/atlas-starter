import { router, type Href } from "expo-router";
import { Pressable, View } from "react-native";
import { Text } from "@/components/text";
import { Eyebrow, Screen, ScreenHeader, Section } from "@/components/ui";
import { WORKSPACES } from "@/lib/workspaces";
import { space, useTheme } from "@/theme";

/** The launchpad. This is the first version: a list of the workspaces. The real Home (Today, timer, cards) replaces it next. */
export default function Home() {
  const t = useTheme();
  const date = new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
  return (
    <Screen>
      <ScreenHeader title="Atlas" />
      <Eyebrow>{date}</Eyebrow>
      <Section title="Workspaces">
        {WORKSPACES.map(workspace => (
          <Pressable key={workspace.key} accessibilityRole="button" onPress={() => router.push(workspace.href as Href)}
            style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 64, paddingVertical: space.md, borderBottomWidth: 1, borderBottomColor: t.border, backgroundColor: pressed ? t.surfaceHover : "transparent" })}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ color: t.ink, fontSize: 17, fontWeight: "600" }}>{workspace.title}</Text>
              <Text style={{ color: t.inkMuted, fontSize: 13 }}>{workspace.blurb}</Text>
            </View>
            <Text style={{ color: t.inkMuted, fontSize: 22 }}>›</Text>
          </Pressable>
        ))}
      </Section>
    </Screen>
  );
}
