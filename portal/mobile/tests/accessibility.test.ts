import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const src = new URL("../src/", import.meta.url).pathname;
const walk = (dir: string): string[] => readdirSync(dir).flatMap(name => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? walk(path) : /\.tsx$/.test(name) ? [path] : [];
});
const files = walk(src).map(file => ({ name: relative(src, file), text: readFileSync(file, "utf8") }));

test("every Pressable says what it is to VoiceOver (it has an accessibilityRole)", () => {
  const missing: string[] = [];
  for (const { name, text } of files) {
    for (const match of text.matchAll(/<Pressable\b/g)) {
      const window = text.slice(match.index, match.index + 900);
      const openTag = window.slice(0, window.search(/<\/Pressable>|\/>\s*[)}]/) === -1 ? 900 : window.search(/<\/Pressable>|\/>\s*[)}]/));
      if (!/accessibilityRole|\{\.\.\.link\(/.test(openTag)) missing.push(`${name}:${text.slice(0, match.index).split("\n").length}`);
    }
  }
  assert.deepEqual(missing, []);
});

test("text inputs are labelled for VoiceOver by default, and large text cannot blow up headline numbers", () => {
  const text = readFileSync(join(src, "components/text.tsx"), "utf8");
  assert.match(text, /accessibilityLabel=\{[^}]*placeholder/, "TextInput falls back to its placeholder as its label");
  assert.match(text, /maxFontSizeMultiplier/, "Text caps how far Dynamic Type can scale it");
  const ui = readFileSync(join(src, "components/ui.tsx"), "utf8");
  assert.match(ui, /export function Headline[\s\S]*?maxFontSizeMultiplier/, "headline numerals have a tighter cap");
});

test("section titles are announced as headings and tabs describe their badge", () => {
  const ui = readFileSync(join(src, "components/ui.tsx"), "utf8");
  assert.match(ui, /export function Section[\s\S]*?accessibilityRole="header"/);
  assert.match(ui, /accessibilityLabel=\{tab\.badge \? `\$\{tab\.label\}, \$\{tab\.badge\}`/);
});
