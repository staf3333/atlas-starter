import { StyleSheet, Text as RNText, TextInput as RNTextInput, type TextInputProps, type TextProps } from "react-native";
import { numFamily, uiFamily } from "@/theme/fonts";
import { useTheme } from "@/theme";

/** Text in the web app's typefaces. `mono` uses JetBrains Mono (numerals, labels); a `fontWeight` picks the matching face. */
export function Text({ style, mono, ...rest }: TextProps & { mono?: boolean }) {
  const t = useTheme();
  const flat = StyleSheet.flatten(style) ?? {};
  const family = flat.fontFamily ?? (mono ? numFamily(flat.fontWeight) : uiFamily(flat.fontWeight));
  // The family already carries the weight; a leftover fontWeight would make iOS fake-bold it.
  return <RNText {...rest} style={[{ color: t.ink }, flat, { fontFamily: family, fontWeight: "normal" }]} />;
}

export function TextInput({ style, ...rest }: TextInputProps) {
  const t = useTheme();
  const flat = StyleSheet.flatten(style) ?? {};
  return <RNTextInput placeholderTextColor={t.inkMuted} selectionColor={t.signal} cursorColor={t.signal} {...rest}
    style={[{ color: t.ink }, flat, { fontFamily: flat.fontFamily ?? uiFamily(flat.fontWeight), fontWeight: "normal" }]} />;
}
