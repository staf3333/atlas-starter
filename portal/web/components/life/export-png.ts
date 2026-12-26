/** Rasterizes an SVG in the browser. The page CSP blocks blob: images, so everything travels as data: URLs. */

async function dataUrl(url: string): Promise<string> {
  const blob = await (await fetch(url)).blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/** An SVG used as an image cannot see page fonts, so the Latin faces it needs are embedded in it. */
async function embeddedFonts(families: string[]): Promise<string> {
  const wanted = families.flatMap(list => list.split(",")).map(name => name.trim().replace(/['"]/g, ""));
  const faces: { rule: CSSFontFaceRule; base: string }[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      for (const rule of Array.from(sheet.cssRules)) {
        if (rule instanceof CSSFontFaceRule) faces.push({ rule, base: sheet.href ?? document.baseURI });
      }
    } catch { /* Cross-origin sheets are not ours to read. */ }
  }
  const css = await Promise.all(faces.map(async ({ rule, base }) => {
    const family = rule.style.getPropertyValue("font-family").trim().replace(/['"]/g, "");
    const range = rule.style.getPropertyValue("unicode-range");
    const source = /url\(["']?([^"')]+)["']?\)/.exec(rule.style.getPropertyValue("src"))?.[1];
    if (!source || !wanted.includes(family) || (range && !/U\+0{1,4}-0{0,2}FF/i.test(range))) return "";
    const weight = rule.style.getPropertyValue("font-weight") || "400";
    return `@font-face{font-family:"${family}";font-weight:${weight};src:url(${await dataUrl(new URL(source, base).href)})}`;
  }));
  return css.join("");
}

export async function svgToPng(svg: SVGSVGElement, width: number, height: number, families: string[]): Promise<Blob> {
  const copy = svg.cloneNode(true) as SVGSVGElement;
  copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  copy.setAttribute("width", String(width));
  copy.setAttribute("height", String(height));
  const style = document.createElementNS("http://www.w3.org/2000/svg", "style");
  // If a font cannot be fetched the poster still renders in the system fallback.
  style.textContent = await embeddedFonts(families).catch(() => "");
  copy.insertBefore(style, copy.firstChild);
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(copy))}`;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas is unavailable");
  context.drawImage(image, 0, 0, width, height);
  return new Promise((resolve, reject) =>
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("PNG export failed")), "image/png"));
}
