import { View } from "react-native";
import { Text } from "@/components/text";
import { Num } from "@/components/ui";
import { useTheme } from "@/theme";

/** A title, a quieter line under it, and an amount on the right: the row shape Finance lists share. */
export function AmountRow({ title, sub, value, tone }: { title: string; sub: string; value: string; tone?: string }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 52, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: t.border }}>
      <View style={{ flex: 1 }}>
        <Text style={{ color: t.ink, fontSize: 15 }} numberOfLines={1}>{title}</Text>
        <Text style={{ color: t.inkMuted, fontSize: 13 }} numberOfLines={1}>{sub}</Text>
      </View>
      <Num color={tone}>{value}</Num>
    </View>
  );
}
