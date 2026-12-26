import { StyleSheet, Text as RNText, TextInput as RNTextInput, type TextInputProps, type TextProps } from "react-native";
import { numFamily, uiFamily } from "@/theme/fonts";
import { useTheme } from "@/theme";

/**
 * How far iOS Dynamic Type may scale text before a fixed layout would break. Body text follows the setting up to 1.5x; headline numerals,
 * labels and tabs pass tighter caps. Beyond the cap, text stops growing but the layout still holds.
 */
export const DEFAULT_MAX_SCALE = 1.5;

/** Text in the web app's typefaces. `mono` uses JetBrains Mono (numerals, labels); a `fontWeight` picks the matching face. */
export function Text({ style, mono, ...rest }: TextProps & { mono?: boolean }) {
  const t = useTheme();
  const flat = StyleSheet.flatten(style) ?? {};
  const family = flat.fontFamily ?? (mono ? numFamily(flat.fontWeight) : uiFamily(flat.fontWeight));
  // The family already carries the weight; a leftover fontWeight would make iOS fake-bold it.
  return <RNText maxFontSizeMultiplier={DEFAULT_MAX_SCALE} {...rest} style={[{ color: t.ink }, flat, { fontFamily: family, fontWeight: "normal" }]} />;
}

export function TextInput({ style, ...rest }: TextInputProps) {
  const t = useTheme();
  const flat = StyleSheet.flatten(style) ?? {};
  // A field with only a placeholder would lose its name as soon as something is typed, so the placeholder is its default label.
  return <RNTextInput placeholderTextColor={t.inkMuted} selectionColor={t.signal} cursorColor={t.signal} maxFontSizeMultiplier={DEFAULT_MAX_SCALE}
    accessibilityLabel={rest.accessibilityLabel ?? rest.placeholder} {...rest}
    style={[{ color: t.ink }, flat, { fontFamily: flat.fontFamily ?? uiFamily(flat.fontWeight), fontWeight: "normal" }]} />;
}
