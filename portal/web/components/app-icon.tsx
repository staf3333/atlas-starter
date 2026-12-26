import React from "react";

/** Shared Dark Swiss Instrument "In The Lab" basketball-flask icon artwork. */
export type AppIconVariant = "favicon" | "apple";

const TILE_BG = "linear-gradient(180deg, #171a1d 0%, #111316 48%, #0b0c0d 100%)";
const FLASK_OUTLINE = "M 76 60.2 A 46 46 0 1 0 104 60.2 L 104 39 L 109 39 L 109 29.5 L 71 29.5 L 71 39 L 76 39 Z";
const LIQUID_FILL = "M 44 104 L 136 104 A 46 46 0 0 1 44 104 Z";

export default function AppIcon({ size, variant = "apple" }: { size: number; variant?: AppIconVariant }) {
  const isFavicon = variant === "favicon";
  const outerInset = isFavicon ? Math.max(2, Math.round(size * 0.022)) : 0;
  const tileSize = size - outerInset * 2;
  const outerBorder = isFavicon ? Math.max(2, Math.round(size * 0.018)) : 0;
  const innerInset = Math.round(size * 0.072);
  const innerFrameSize = size - innerInset * 2;
  const glowSize = Math.round(size * 0.88);
  const glowTop = Math.round(size * 0.14);

  return (
    <div
      style={{
        width: size,
        height: size,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: isFavicon ? "transparent" : TILE_BG,
        position: "relative"
      }}
    >
      <div
        style={{
          width: tileSize,
          height: tileSize,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          position: "relative",
          background: TILE_BG,
          borderRadius: isFavicon ? Math.round(size * 0.21) : 0,
          border: isFavicon ? `${outerBorder}px solid #383e46` : "none",
          overflow: "hidden"
        }}
      >
        {!isFavicon && (
          <div
            style={{
              position: "absolute",
              top: innerInset,
              left: innerInset,
              width: innerFrameSize,
              height: innerFrameSize,
              borderRadius: Math.round(size * 0.155),
              border: `${Math.max(1, Math.round(size * 0.011))}px solid #262a2f`,
              display: "flex"
            }}
          />
        )}
        <div
          style={{
            position: "absolute",
            top: glowTop - outerInset - outerBorder,
            left: Math.round((tileSize - outerBorder * 2 - glowSize) / 2),
            width: glowSize,
            height: glowSize,
            borderRadius: glowSize,
            background: "radial-gradient(circle, rgba(238, 115, 71, 0.24) 0%, rgba(238, 115, 71, 0.07) 40%, rgba(238, 115, 71, 0) 68%)",
            display: "flex"
          }}
        />
        <svg
          width={size}
          height={size}
          viewBox="0 0 180 180"
          style={{ position: "relative" }}
        >
          <path d={LIQUID_FILL} fill="#ee7347" />
          <line x1="44" y1="104" x2="136" y2="104" stroke="#f2f1ed" strokeWidth={5.8} strokeLinecap="butt" />
          <line x1="90" y1="73" x2="90" y2="135" stroke="#f2f1ed" strokeWidth={5.8} strokeLinecap="butt" />
          <path d="M 56 73 Q 90 105 124 73" fill="none" stroke="#f2f1ed" strokeWidth={5.2} strokeLinecap="butt" />
          <path d="M 56 135 Q 90 103 124 135" fill="none" stroke="#f2f1ed" strokeWidth={5.2} strokeLinecap="butt" />
          <path d={FLASK_OUTLINE} fill="none" stroke="#f2f1ed" strokeWidth={6.4} strokeLinejoin="miter" />
          <line x1="76" y1="45.5" x2="87.5" y2="45.5" stroke="#f2f1ed" strokeWidth={3} strokeLinecap="butt" />
          <line x1="76" y1="51" x2="87.5" y2="51" stroke="#f2f1ed" strokeWidth={3} strokeLinecap="butt" />
          <line x1="76" y1="56.5" x2="87.5" y2="56.5" stroke="#f2f1ed" strokeWidth={3} strokeLinecap="butt" />
        </svg>
      </div>
    </div>
  );
}

/** Crisp theme-adaptive basketball-flask mark for the header (18px) and unlock screen (56px). */
export function AtlasBrandMark({ size = 18 }: { size?: number }) {
  const detailed = size >= 32;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 180 180"
      aria-hidden="true"
      shapeRendering="geometricPrecision"
    >
      <path d={LIQUID_FILL} fill="var(--signal)" />
      <line x1="44" y1="104" x2="136" y2="104" stroke="var(--ink)" strokeWidth={detailed ? 5.8 : 9} strokeLinecap="butt" />
      <line x1="90" y1={detailed ? 73 : 74} x2="90" y2={detailed ? 135 : 134} stroke="var(--ink)" strokeWidth={detailed ? 5.8 : 8.5} strokeLinecap="butt" />
      <path d="M 56 73 Q 90 105 124 73" fill="none" stroke="var(--ink)" strokeWidth={detailed ? 5.2 : 7.5} strokeLinecap="butt" />
      <path d="M 56 135 Q 90 103 124 135" fill="none" stroke="var(--ink)" strokeWidth={detailed ? 5.2 : 7.5} strokeLinecap="butt" />
      <path d={FLASK_OUTLINE} fill="none" stroke="var(--ink)" strokeWidth={detailed ? 6.4 : 10.5} strokeLinejoin="miter" />
      {detailed && (
        <>
          <line x1="76" y1="45.5" x2="87.5" y2="45.5" stroke="var(--ink)" strokeWidth={3} strokeLinecap="butt" />
          <line x1="76" y1="51" x2="87.5" y2="51" stroke="var(--ink)" strokeWidth={3} strokeLinecap="butt" />
          <line x1="76" y1="56.5" x2="87.5" y2="56.5" stroke="var(--ink)" strokeWidth={3} strokeLinecap="butt" />
        </>
      )}
    </svg>
  );
}
