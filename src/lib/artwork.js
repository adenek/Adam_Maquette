import tinycolor from 'tinycolor2';

/** Background changes refresh the source preview, without discarding rebuilt artwork. */
export function withCleanedSource(item, image, cleanKey) {
  return { ...item, image, cleanKey, svg: item.reconstruction ? item.svg : null };
}

export function isHexColor(value) {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
}

// Rebuilds use hex paints. Older traces can also use named colors and RGB.
const paint = /\s(fill|stroke)\s*=\s*(["'])([^"'<>]{1,80})\2/gi;

function parsePaint(value) {
  if (isHexColor(value)) return { hex: value.toLowerCase(), alpha: 1 };
  if (value === 'none') return null;
  const color = tinycolor(value);
  if (!color.isValid() || !color.getAlpha()) return null;
  return { hex: color.toHexString(), alpha: color.getAlpha() };
}

export function decalPalette(svg) {
  const colors = new Set();
  for (const match of (svg ?? '').matchAll(paint)) {
    const ink = parsePaint(match[3]);
    if (ink) colors.add(ink.hex);
  }
  return [...colors];
}

// Derive the preview and print artwork from the untouched rebuild. A replacement
// is keyed by its original ink, so two inks can swap without cascading.
export function decalSvg({ svg, colorOverrides }) {
  if (!svg || !colorOverrides) return svg;
  const result = svg.replace(paint, (attribute, name, quote, value) => {
    const ink = parsePaint(value);
    if (!ink) return attribute;
    const color = colorOverrides[ink.hex] ?? colorOverrides.all;
    if (!isHexColor(color)) return attribute;
    const replacement = ink.alpha === 1 ? color : tinycolor(color).setAlpha(ink.alpha).toRgbString();
    return ` ${name}=${quote}${replacement}${quote}`;
  });
  // SVG defaults to black for shapes without a fill. Keep the default inside
  // the root element because sheet export replaces the outer SVG viewport.
  if (!isHexColor(colorOverrides.all)) return result;
  return result.replace(/<svg\b[^>]*>/i, root => {
    const fill = root.match(/\sfill\s*=\s*(?:"[^"]*"|'[^']*')/i)?.[0] ?? ` fill="${colorOverrides.all}"`;
    return `${root}<g${fill}>`;
  }).replace(/<\/svg>\s*$/i, '</g></svg>');
}
