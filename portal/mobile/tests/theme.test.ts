import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dark, light, type Palette } from "../src/theme/tokens";
import { normalizeWeight, numFamily, uiFamily } from "../src/theme/fonts";
import { DEFAULT_PREFERENCE, parsePreference, resolved } from "../src/theme/preference";

const css = readFileSync(new URL("../../web/app/themes.css", import.meta.url), "utf8");
const block = (re: RegExp) => Object.fromEntries([...(re.exec(css)![1]).matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)].map(m => [m[1], m[2].trim()]));
const darkCss = block(/:root\s*\{(.*?)\n\}/s), lightCss = { ...darkCss, ...block(/:root\[data-theme="light"\]\s*\{(.*?)\n\}/s) };
const camel = (k: string) => k.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase());

function check(name: string, palette: Palette, vars: Record<string, string>) {
  const colorVars = Object.keys(vars).filter(k => !/^(font|r|text|line)-/.test(k));
  for (const key of colorVars) {
    const chart = /^chart-(\d)$/.exec(key), pie = /^pie-(\d+)$/.exec(key);
    const actual = chart ? palette.chart[Number(chart[1]) - 1] : pie ? palette.pie[Number(pie[1]) - 1] : (palette as Record<string, unknown>)[camel(key)];
    assert.equal(actual, vars[key], `${name}: --${key}`);
  }
  assert.equal(palette.chart.length, 9);
  assert.equal(palette.pie.length, 12);
}

test("the dark palette matches the web app's themes.css exactly", () => check("dark", dark, darkCss));
test("the light palette matches the web app's themes.css exactly", () => check("light", light, lightCss));

test("text and ink keep readable contrast in both palettes", () => {
  const lum = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  for (const [name, p] of [["dark", dark], ["light", light]] as const) {
    assert.ok(ratio(p.ink, p.canvas) >= 7, `${name}: ink on canvas`);
    assert.ok(ratio(p.inkMuted, p.canvas) >= 4.5, `${name}: muted ink on canvas`);
    assert.ok(ratio(p.inkMuted, p.surface) >= 4.5, `${name}: muted ink on surface`);
    assert.ok(ratio("#ffffff", p.accentSolid) >= 4.5, `${name}: white on the primary button`);
  }
});

test("font weights map to the right faces and unknown values fall back to regular", () => {
  assert.deepEqual([400, 500, 600, 700].map(normalizeWeight), [400, 500, 600, 700]);
  assert.equal(normalizeWeight("bold"), 700);
  assert.equal(normalizeWeight("600"), 600);
  assert.equal(normalizeWeight(undefined), 400);
  assert.equal(normalizeWeight("heavy"), 400);
  assert.equal(uiFamily("600"), "PlusJakartaSans_600SemiBold");
  assert.equal(numFamily(700), "JetBrainsMono_700Bold");
});

test("the theme preference accepts only the three known choices and system follows iOS", () => {
  assert.equal(parsePreference("light"), "light");
  assert.equal(parsePreference("sepia"), DEFAULT_PREFERENCE);
  assert.equal(parsePreference(null), DEFAULT_PREFERENCE);
  assert.equal(resolved("system", true), "dark");
  assert.equal(resolved("system", false), "light");
  assert.equal(resolved("light", true), "light");
});
