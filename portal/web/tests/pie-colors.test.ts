import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { coalescePieRows, MIN_PIE_NEIGHBOR_DISTANCE, PIE_COLORS, PIE_DIMMED_OPACITY, PIE_PALETTE, PIE_SURFACES, pieColorDistance, pieColors } from "../lib/finance/pie-colors";

test("neighboring slices remain separated around the full ring in both themes, even when dimmed", () => {
  for (let size = 1; size <= 48; size++) {
    const names = Array.from({ length: size }, (_, index) => `Category ${index}`);
    const colors = pieColors(names, name => PIE_COLORS[Number(name.split(" ")[1]) % 12]);
    const indices = [...colors.values()].map(color => PIE_COLORS.indexOf(color));
    assert.equal(colors.size, size);
    assert.ok(indices.every(index => index >= 0));
    if (size <= 12) assert.equal(new Set(indices).size, size, "Small pies must not repeat colors");
    if (size > 1) for (let i = 0; i < size; i++) {
      assert.ok(pieColorDistance(indices[i], indices[(i + 1) % size]) >= MIN_PIE_NEIGHBOR_DISTANCE,
        `Adjacent colors must meet the perceptual threshold for ${size} slices, including the closing edge`);
    }
    assert.deepEqual(pieColors(names, name => PIE_COLORS[Number(name.split(" ")[1]) % 12]), colors);
  }
});

test("the allocator preserves preferred identities where possible and repairs collisions", () => {
  assert.equal(pieColors(["Housing"], () => PIE_COLORS[3]).get("Housing"), PIE_COLORS[3]);
  const colors = pieColors(["Housing", "Dining", "Travel"], () => PIE_COLORS[3]);
  assert.equal(new Set(colors.values()).size, 3);
  assert.deepEqual(pieColors([]), new Map());
  assert.throws(() => pieColors(["Same", "Same"]), /unique/);
  assert.equal(PIE_DIMMED_OPACITY, .8);
});

test("CSS palette values match the measured colors for explicit and system themes", () => {
  const css = readFileSync(new URL("../app/themes.css", import.meta.url), "utf8");
  const blocks = [css.slice(0, css.indexOf(':root[data-theme="light"]')),
    css.slice(css.indexOf(':root[data-theme="light"]'), css.indexOf("@media")), css.slice(css.indexOf("@media"))];
  for (const [blockIndex, block] of blocks.entries()) {
    assert.ok(block.includes(`--surface: ${blockIndex === 0 ? PIE_SURFACES.dark : PIE_SURFACES.light};`));
    for (const [index, color] of PIE_PALETTE.entries()) {
      assert.ok(block.includes(`--pie-${index + 1}: ${blockIndex === 0 ? color.dark : color.light};`));
    }
  }
});

test("pie colors retain graphical contrast against both card surfaces", () => {
  const rgb = (hex: string) => [1, 3, 5].map(offset => parseInt(hex.slice(offset, offset + 2), 16) / 255);
  const luminance = (channels: number[]) => {
    const linear = channels.map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
    return linear[0] * .2126 + linear[1] * .7152 + linear[2] * .0722;
  };
  for (const theme of ["dark", "light"] as const) {
    const background = rgb(PIE_SURFACES[theme]), base = luminance(background);
    for (const color of PIE_PALETTE) for (const opacity of [1, PIE_DIMMED_OPACITY]) {
      const value = luminance(rgb(color[theme]).map((channel, i) => channel * opacity + background[i] * (1 - opacity)));
      const contrast = (Math.max(value, base) + .05) / (Math.min(value, base) + .05);
      assert.ok(contrast >= 3, `${theme} ${color[theme]} at opacity ${opacity} must remain visible against its surface`);
    }
  }
});

test("duplicate holding labels aggregate without changing financial totals", () => {
  assert.deepEqual(coalescePieRows([{ name: "Example holding", value_cents: 10000 },
    { name: "Example holding", value_cents: 5000 }, { name: "Credit", value_cents: -500 }]),
  [{ name: "Example holding", value_cents: 15000 }, { name: "Credit", value_cents: -500 }]);
  assert.throws(() => coalescePieRows([{ name: "Unsafe", value_cents: Number.MAX_SAFE_INTEGER },
    { name: "Unsafe", value_cents: 1 }]), /integer cents/);
});
