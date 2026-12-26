import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { THEME_CANVAS, nextToggleTheme, parseTheme, resolvedTheme } from "../lib/theme";
import { ThemeProvider, ThemeToggle } from "../components/theme-provider";
import AppIcon, { AtlasBrandMark } from "../components/app-icon";
import manifest from "../app/manifest";

test("theme preferences preserve the dark default and follow system changes", () => {
  assert.equal(parseTheme(undefined), "dark");
  assert.equal(parseTheme("invalid"), "dark");
  assert.equal(parseTheme("light"), "light");
  assert.equal(resolvedTheme("dark", false), "dark");
  assert.equal(resolvedTheme("light", true), "light");
  assert.equal(resolvedTheme("system", true), "dark");
  assert.equal(resolvedTheme("system", false), "light");
  assert.equal(nextToggleTheme("dark", false), "light");
  assert.equal(nextToggleTheme("light", true), "dark");
  assert.equal(nextToggleTheme("system", true), "light");
  assert.equal(nextToggleTheme("system", false), "dark");
});

test("ThemeToggle renders hydration-safe Dark and Swiss Daylight switches", () => {
  const darkHtml = renderToStaticMarkup(createElement(ThemeProvider, {
    initial: "dark", children: createElement(ThemeToggle)
  }));
  assert.match(darkHtml, /aria-label="Switch to Swiss Daylight theme"/);
  assert.match(darkHtml, />Daylight<\/span>/);

  const lightHtml = renderToStaticMarkup(createElement(ThemeProvider, {
    initial: "light", children: createElement(ThemeToggle)
  }));
  assert.match(lightHtml, /aria-label="Switch to Dark Swiss Instrument theme"/);
  assert.match(lightHtml, />Dark<\/span>/);

  const compactHtml = renderToStaticMarkup(createElement(ThemeProvider, {
    initial: "dark", children: createElement(ThemeToggle, { iconOnly: true })
  }));
  assert.match(compactHtml, /aria-label="Switch to Swiss Daylight theme"/);
  assert.doesNotMatch(compactHtml, /atlas-util-label/);
});

function luminance(hex: string) {
  const channels = hex.replace("#", "").match(/../g)!.map(channel => {
    const value = parseInt(channel, 16) / 255;
    return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
  });
  return .2126 * channels[0] + .7152 * channels[1] + .0722 * channels[2];
}
test("theme tokens keep readable text and selected controls in both palettes", () => {
  const source = readFileSync(new URL("../app/themes.css", import.meta.url), "utf8");
  const blocks = [source.slice(0, source.indexOf(':root[data-theme="light"]')),
    source.slice(source.indexOf(':root[data-theme="light"]'), source.indexOf("@media"))];
  for (const [i, block] of blocks.entries()) {
    const tokens = Object.fromEntries([...block.matchAll(/--([\w-]+):\s*(#[\da-f]{6})\s*;/g)].map(match => [match[1], match[2]]));
    const contrast = (a: string, b: string) => {
      const values = [luminance(a), luminance(b)].sort((a, b) => b - a);
      return (values[0] + .05) / (values[1] + .05);
    };
    for (const background of ["canvas", "surface", "surface-raised", "surface-input", "surface-hover"]) {
      assert.ok(contrast(tokens["ink-muted"], tokens[background]) >= 6, `Small labels must stay legible on ${background}`);
    }
    for (const name of ["ink", "ink-muted", "accent", "positive", "warning", "negative"]) {
      assert.ok(contrast(tokens[name], tokens.surface) >= 4.5, `${name} must have readable text contrast`);
    }
    assert.ok(contrast("#ffffff", tokens["accent-solid"]) >= 4.5, "Selected controls must have readable white text");
    assert.equal(tokens.canvas, i === 0 ? THEME_CANVAS.dark : THEME_CANVAS.light, "Browser chrome must match the theme canvas");
    if (i === 0) for (let chart = 1; chart <= 9; chart++) {
      assert.ok(contrast(tokens[`chart-${chart}`], tokens.surface) >= 3, "Dark chart colors must remain distinguishable from the surface");
    }
  }
});

test("app icons, header brand mark, and manifest align with Dark Swiss Instrument", () => {
  const webManifest = manifest();
  assert.equal(webManifest.background_color, THEME_CANVAS.dark);
  assert.equal(webManifest.theme_color, THEME_CANVAS.dark);
  assert.deepEqual(webManifest.icons?.map(icon => icon.src), ["/icon", "/apple-icon"]);

  const faviconHtml = renderToStaticMarkup(createElement(AppIcon, { size: 512, variant: "favicon" }));
  const appleHtml = renderToStaticMarkup(createElement(AppIcon, { size: 180, variant: "apple" }));
  for (const html of [faviconHtml, appleHtml]) {
    assert.match(html, /#ee7347/);
    assert.match(html, /#f2f1ed/);
    assert.doesNotMatch(html, /#1f3b73|#79b8ff|<clipPath/i);
  }
  assert.match(faviconHtml, /border-radius:108px/);
  assert.match(appleHtml, /border-radius:0/);

  const brandHtml = renderToStaticMarkup(createElement(AtlasBrandMark));
  assert.match(brandHtml, /width="18"/);
  assert.match(brandHtml, /var\(--signal\)/);
  assert.match(brandHtml, /var\(--ink\)/);
  assert.doesNotMatch(brandHtml, /y1="45\.5"/);

  const unlockBrandHtml = renderToStaticMarkup(createElement(AtlasBrandMark, { size: 56 }));
  assert.match(unlockBrandHtml, /width="56"/);
  assert.match(unlockBrandHtml, /y1="45\.5"/);
  assert.match(unlockBrandHtml, /y1="56\.5"/);

  const unlockPageSource = readFileSync(new URL("../app/unlock/page.tsx", import.meta.url), "utf8");
  assert.match(unlockPageSource, /AtlasBrandMark/);
  assert.doesNotMatch(unlockPageSource, /unlock-mark[^>]*>A</);
});
