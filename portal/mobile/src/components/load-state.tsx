import { View } from "react-native";
import { Button, Notice } from "@/components/ui";
import { radius, space, useTheme } from "@/theme";

/** A placeholder block. Deliberately still (no shimmer), so it is calm for everyone and needs no Reduce Motion handling. */
export function Skeleton({ height = 16, width = "100%" }: { height?: number; width?: number | `${number}%` }) {
  const t = useTheme();
  return <View style={{ height, width, borderRadius: radius.sm, backgroundColor: t.surfaceInput }} />;
}

/** Two card-shaped placeholders: what a screen shows while its data is on the way. */
export function Skeletons() {
  const t = useTheme();
  return (
    <View accessible accessibilityLabel="Loading" accessibilityRole="progressbar" style={{ gap: space.md }}>
      {[0, 1].map(key => (
        <View key={key} style={{ gap: space.sm, padding: space.lg, borderRadius: radius.md, borderWidth: 1, borderColor: t.border, backgroundColor: t.surface }}>
          <Skeleton height={12} width="35%" /><Skeleton height={30} width="55%" /><Skeleton height={12} /><Skeleton height={12} width="80%" />
        </View>
      ))}
    </View>
  );
}

/**
 * What to show when a screen has nothing to show yet: placeholders while loading, and otherwise why: the app being too old to read
 * the server's data, or the server being out of reach (with a retry).
 */
export function LoadState({ what, loading, unreadable, onRetry }: { what: string; loading: boolean; unreadable?: boolean; onRetry: () => void }) {
  if (loading) return <Skeletons />;
  if (unreadable) return <Notice tone="bad">This version of the app can't read the server's {what}. Update the app.</Notice>;
  return (
    <View style={{ gap: space.sm }}>
      <Notice tone="bad">Could not reach the Atlas server.</Notice>
      <Button label="Retry" onPress={onRetry} />
    </View>
  );
}
