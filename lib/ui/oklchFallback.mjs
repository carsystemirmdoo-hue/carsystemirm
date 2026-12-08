/**
 * `oklch()` → `rgb()` za inline stilove na starim pregledačima (2026-12-08).
 *
 * PostCSS korak (scripts/postcss/legacy-browser-fallbacks.cjs) pokriva CSS
 * fajlove, ali ne i boje koje React upisuje u `style` (Befar uzorci tvrdoće,
 * akcenti proizvoda kroz `--product-active-color`…). Chrome 109 (Windows 7/8.1)
 * takvu deklaraciju odbaci, pa uzorak ostane prazan. Klijentski deo
 * (components/theme/LegacyInlineColorFallback.tsx) poziva ovo SAMO kad
 * pregledač ne zna `oklch()`; moderni pregledač nikad ne vidi izmenu.
 *
 * Boja van sRGB opsega se odseca po kanalu — dovoljno za rezervu.
 */

const OKLCH = /oklch\(\s*([^)]*?)\s*\)/gi;

function parseNumber(token, percentScale) {
  if (token === "none") return 0;
  if (token.endsWith("%")) return (Number.parseFloat(token) / 100) * percentScale;
  return Number.parseFloat(token);
}

function parseHue(token) {
  if (token === "none") return 0;
  const value = Number.parseFloat(token);
  if (token.endsWith("turn")) return value * 360;
  if (token.endsWith("rad")) return (value * 180) / Math.PI;
  if (token.endsWith("grad")) return value * 0.9;
  return value;
}

function toSrgbChannel(linear) {
  const clipped = Math.min(1, Math.max(0, linear));
  const encoded =
    clipped <= 0.0031308 ? 12.92 * clipped : 1.055 * clipped ** (1 / 2.4) - 0.055;
  return Math.round(Math.min(1, Math.max(0, encoded)) * 255);
}

/**
 * Jedna `oklch(...)` vrednost (samo unutrašnjost zagrade) → `rgb(...)` ili
 * `null` kad se ne može pročitati (npr. sadrži `var()` ili `calc()`).
 */
export function oklchArgumentsToRgb(argumentsText) {
  if (/[a-z]+\(/i.test(argumentsText)) return null;
  const [channels, alphaText] = argumentsText.split("/").map((part) => part.trim());
  const tokens = channels.split(/[\s,]+/).filter(Boolean);
  if (tokens.length !== 3) return null;

  const lightness = parseNumber(tokens[0], 1);
  const chroma = parseNumber(tokens[1], 0.4);
  const hue = (parseHue(tokens[2]) * Math.PI) / 180;
  if (![lightness, chroma, hue].every(Number.isFinite)) return null;

  const a = chroma * Math.cos(hue);
  const b = chroma * Math.sin(hue);

  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;

  const red = toSrgbChannel(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s);
  const green = toSrgbChannel(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s);
  const blue = toSrgbChannel(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s);

  if (alphaText === undefined || alphaText === "") return `rgb(${red}, ${green}, ${blue})`;
  const alpha = parseNumber(alphaText, 1);
  if (!Number.isFinite(alpha)) return null;
  return `rgba(${red}, ${green}, ${blue}, ${Math.min(1, Math.max(0, alpha))})`;
}

/** Zameni svaki čitljiv `oklch(...)` u tekstu stila; ostalo ostaje netaknuto. */
export function replaceOklch(styleText) {
  if (!styleText || !/oklch\(/i.test(styleText)) return styleText;
  return styleText.replace(OKLCH, (match, inner) => oklchArgumentsToRgb(inner) ?? match);
}
