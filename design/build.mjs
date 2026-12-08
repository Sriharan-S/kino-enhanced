// Kino's design tokens (roadmap C-23.3) from one source, written for every client (C-23.3.7):
//   design/tokens.json                                         the tokens, for people and future clients
//   ../kino-enhanced-web/src/ui/tokens.css                      CSS custom properties (web, Material 3 Expressive)
//   ../kino-enhanced-windows/src/Kino.App/Themes/KinoColors.xaml  WinUI accent and brand colours (Windows, native)
//   ../kino-enhanced-android/app/src/main/kotlin/.../ui/theme/KinoColors.kt  Compose colour schemes (Android); and its
//     adaptive launcher icon and logo as VectorDrawables (app/src/main/res)
//   icons: web favicon.svg, kino.png (512), apple-touch; Windows Assets/Kino.ico (16-256) and Kino.png (256)
// Colours are the original Kino's (github.com/Sriharan-S/kino): the "Trinity" seeds ultraviolet #9879EF, orchid
// #C331D8 and coral #D86B75, through Material's TonalSpot scheme (spec 2021) as materialkolor builds it there; dark
// is the default theme, light the "Daylight" theme. The logo is the original's (site/branding/kino-logo.svg).
// Shape, motion and type follow Material 3 Expressive (m3.material.io; see design/README.md for the sources).
//   npm install && npm run build      (from design/)
//   npm run check                     fails if a generated file is out of date
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { argbFromHex, hexFromArgb, Hct, TonalPalette, DynamicScheme, MaterialDynamicColors } from "@material/material-color-utilities";
import { Resvg } from "@resvg/resvg-js";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "..");
const web = resolve(repo, "../kino-enhanced-web");
const win = resolve(repo, "../kino-enhanced-windows");
const android = resolve(repo, "../kino-enhanced-android");
const check = process.argv.includes("--check");
let stale = 0;

// ---- Colour --------------------------------------------------------------------------------------------------------

const SEEDS = { primary: "#9879EF", secondary: "#C331D8", tertiary: "#D86B75" };
const TONAL_SPOT = 2; // Variant.TONAL_SPOT (not exported by the package)
const P = argbFromHex(SEEDS.primary);
const hue = Hct.fromInt(P).hue;
const palettes = {
  primary: TonalPalette.fromHueAndChroma(hue, 36),
  secondary: TonalPalette.fromInt(argbFromHex(SEEDS.secondary)), // the original passes its seeds as whole colours
  tertiary: TonalPalette.fromInt(argbFromHex(SEEDS.tertiary)),
  neutral: TonalPalette.fromHueAndChroma(hue, 6),
  neutralVariant: TonalPalette.fromHueAndChroma(hue, 8),
};
const scheme = (isDark) =>
  new DynamicScheme({
    sourceColorArgb: P,
    variant: TONAL_SPOT,
    contrastLevel: 0,
    isDark,
    primaryPalette: palettes.primary,
    secondaryPalette: palettes.secondary,
    tertiaryPalette: palettes.tertiary,
    neutralPalette: palettes.neutral,
    neutralVariantPalette: palettes.neutralVariant,
  });
const ROLES = [
  "primary", "onPrimary", "primaryContainer", "onPrimaryContainer", "inversePrimary",
  "secondary", "onSecondary", "secondaryContainer", "onSecondaryContainer",
  "tertiary", "onTertiary", "tertiaryContainer", "onTertiaryContainer",
  "error", "onError", "errorContainer", "onErrorContainer",
  "background", "onBackground", "surface", "onSurface", "surfaceVariant", "onSurfaceVariant",
  "surfaceDim", "surfaceBright", "surfaceContainerLowest", "surfaceContainerLow", "surfaceContainer",
  "surfaceContainerHigh", "surfaceContainerHighest", "inverseSurface", "inverseOnSurface",
  "outline", "outlineVariant", "shadow", "scrim",
  "primaryFixed", "primaryFixedDim", "onPrimaryFixed", "onPrimaryFixedVariant",
  "secondaryFixed", "secondaryFixedDim", "onSecondaryFixed", "onSecondaryFixedVariant",
  "tertiaryFixed", "tertiaryFixedDim", "onTertiaryFixed", "onTertiaryFixedVariant",
];
const hex = (argb) => hexFromArgb(argb).toUpperCase();
const colours = (isDark) => {
  const s = scheme(isDark);
  return Object.fromEntries(ROLES.map((r) => [r, hex(MaterialDynamicColors[r].getArgb(s))]));
};
// Kino's own roles, outside Material's set: status colours from the original (ready green, problem red), the
// latency bands (§12). Kino uses no gradients (owner, 2026-12-07): the brand shows as primary and secondary.
// Status is never shown by colour alone (C-23.3.1 AC 3).
const kino = {
  dark: { success: "#6ECB5A", onSuccess: "#0B3900", warning: "#F2C063", onWarning: "#3F2E00", latencyGood: "#6ECB5A", latencyFair: "#F2C063", latencyPoor: "#FFB4AB", host: "#F2C063" },
  light: { success: "#2B6A1E", onSuccess: "#FFFFFF", warning: "#7A5900", onWarning: "#FFFFFF", latencyGood: "#2B6A1E", latencyFair: "#7A5900", latencyPoor: "#BA1A1A", host: "#7A5900" },
};
const tones = (p) => Object.fromEntries([0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 95, 99, 100].map((t) => [t, hex(p.tone(t))]));

const tokens = {
  $description: "Kino design tokens. Generated by design/build.mjs; edit the script, not this file.",
  brand: {
    seeds: SEEDS,
    logo: { mark: "#6750A4", dot: "#FF8A65", ground: "#EADDFF", file: "site/branding/kino-logo.svg" },
    font: { family: "Lexend", file: "site/branding/Lexend_variable.ttf", note: "web only; Windows uses Segoe UI Variable (native)" },
  },
  color: { dark: { ...colours(true), ...kino.dark }, light: { ...colours(false), ...kino.light } },
  palettes: Object.fromEntries(Object.entries(palettes).map(([k, p]) => [k, tones(p)])),
  // m3.material.io/styles/shape/corner-radius-scale
  shape: { none: 0, extraSmall: 4, small: 8, medium: 12, large: 16, largeIncreased: 20, extraLarge: 28, extraLargeIncreased: 32, extraExtraLarge: 48, full: 9999 },
  // m3.material.io/styles/motion/overview/specs, "Web: Convert springs to curves"
  motion: {
    expressiveFastSpatial: { curve: [0.42, 1.67, 0.21, 0.9], ms: 350 },
    expressiveDefaultSpatial: { curve: [0.38, 1.21, 0.22, 1.0], ms: 500 },
    expressiveSlowSpatial: { curve: [0.39, 1.29, 0.35, 0.98], ms: 650 },
    expressiveFastEffects: { curve: [0.31, 0.94, 0.34, 1.0], ms: 150 },
    expressiveDefaultEffects: { curve: [0.34, 0.8, 0.34, 1.0], ms: 200 },
    expressiveSlowEffects: { curve: [0.34, 0.88, 0.34, 1.0], ms: 300 },
  },
  // Material 3 type scale (baseline; px size / line height / weight / tracking px). Emphasized styles use a higher
  // weight (m3.material.io/styles/typography/type-scale-tokens); Kino's emphasized weight is the baseline + 200, up
  // to 700 (Lexend is variable, so any weight renders).
  type: {
    displayLarge: [57, 64, 400, -0.25], displayMedium: [45, 52, 400, 0], displaySmall: [36, 44, 400, 0],
    headlineLarge: [32, 40, 400, 0], headlineMedium: [28, 36, 400, 0], headlineSmall: [24, 32, 400, 0],
    titleLarge: [22, 28, 400, 0], titleMedium: [16, 24, 500, 0.15], titleSmall: [14, 20, 500, 0.1],
    bodyLarge: [16, 24, 400, 0.5], bodyMedium: [14, 20, 400, 0.25], bodySmall: [12, 16, 400, 0.4],
    labelLarge: [14, 20, 500, 0.1], labelMedium: [12, 16, 500, 0.5], labelSmall: [11, 16, 500, 0.5],
  },
  space: [0, 4, 8, 12, 16, 20, 24, 32, 40, 48, 64],
  // m3.material.io/foundations/interaction/states: state-layer opacities
  state: { hover: 0.08, focus: 0.1, pressed: 0.1, dragged: 0.16, disabledContent: 0.38, disabledContainer: 0.12 },
};

// ---- Writers --------------------------------------------------------------------------------------------------------

function emit(path, content) {
  const old = existsSync(path) ? readFileSync(path) : null;
  const next = Buffer.isBuffer(content) ? content : Buffer.from(content);
  if (old && old.equals(next)) return;
  if (check) {
    console.log(`out of date: ${path}`);
    stale++;
    return;
  }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, next);
  console.log(`wrote ${path}`);
}

const kebab = (s) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
function css() {
  const vars = (c) => Object.entries(c).map(([k, v]) => `  --md-sys-color-${kebab(k)}: ${v};`).join("\n");
  const type = Object.entries(tokens.type)
    .map(([k, [size, lh, w, tr]]) => {
      const n = `--md-sys-typescale-${kebab(k)}`;
      return `  ${n}: ${w} ${size / 16}rem/${lh / 16}rem var(--kino-font);\n  ${n}-emphasized: ${Math.min(700, w + 200)} ${size / 16}rem/${lh / 16}rem var(--kino-font);\n  ${n}-tracking: ${tr / size}em;`;
    })
    .join("\n");
  const shape = Object.entries(tokens.shape).map(([k, v]) => `  --md-sys-shape-corner-${kebab(k)}: ${v}px;`).join("\n");
  const motion = Object.entries(tokens.motion)
    .map(([k, { curve, ms }]) => `  --md-sys-motion-${kebab(k)}: ${ms}ms cubic-bezier(${curve.join(", ")});`)
    .join("\n");
  const state = Object.entries(tokens.state).map(([k, v]) => `  --md-sys-state-${kebab(k)}: ${v};`).join("\n");
  return `/* Generated by kino/design/build.mjs from the original Kino's colours and Material 3 Expressive. Don't edit. */
:root {
  --kino-font: Lexend, "Lexend Fallback", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
${shape}
${motion}
${state}
${type}
}

/* Dark is Kino's default theme (the original's "Violet"). */
:root,
:root[data-theme="dark"] {
  color-scheme: dark;
${vars(tokens.color.dark)}
}

/* Light (the original's "Daylight"): when the system asks for it, unless dark is chosen in Kino. */
@media (prefers-color-scheme: light) {
  :root:not([data-theme="dark"]) {
    color-scheme: light;
${vars(tokens.color.light).replace(/^/gm, "  ")}
  }
}
:root[data-theme="light"] {
  color-scheme: light;
${vars(tokens.color.light)}
}
`;
}

function xaml() {
  const p = tokens.palettes.primary;
  const col = (h) => `#FF${h.slice(1)}`;
  const brushes = (c) =>
    ["primary", "onPrimary", "primaryContainer", "onPrimaryContainer", "secondaryContainer", "tertiary", "tertiaryContainer", "success", "warning", "latencyGood", "latencyFair", "latencyPoor", "host"]
      .map((k) => `            <SolidColorBrush x:Key="Kino${k[0].toUpperCase()}${k.slice(1)}Brush" Color="${col(c[k])}" />`)
      .join("\n");
  return `<!-- Generated by kino/design/build.mjs: the original Kino's colours as the WinUI accent, plus Kino's brand brushes.
     Controls stay native Fluent (owner, 2026-12-03); only the accent and these brushes are Kino's. Don't edit. -->
<ResourceDictionary xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
                    xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml">
    <!-- The accent ramp from the primary tonal palette (hue of ${SEEDS.primary}). -->
    <Color x:Key="SystemAccentColor">${col(p[40])}</Color>
    <Color x:Key="SystemAccentColorLight1">${col(p[60])}</Color>
    <Color x:Key="SystemAccentColorLight2">${col(p[70])}</Color>
    <Color x:Key="SystemAccentColorLight3">${col(p[80])}</Color>
    <Color x:Key="SystemAccentColorDark1">${col(p[30])}</Color>
    <Color x:Key="SystemAccentColorDark2">${col(p[20])}</Color>
    <Color x:Key="SystemAccentColorDark3">${col(p[10])}</Color>
    <ResourceDictionary.ThemeDictionaries>
        <ResourceDictionary x:Key="Dark">
${brushes(tokens.color.dark)}
        </ResourceDictionary>
        <ResourceDictionary x:Key="Light">
${brushes(tokens.color.light)}
        </ResourceDictionary>
        <ResourceDictionary x:Key="HighContrast">
            <!-- High contrast uses system colours; Kino's brushes fall back to them. -->
${["Primary", "OnPrimary", "PrimaryContainer", "OnPrimaryContainer", "SecondaryContainer", "Tertiary", "TertiaryContainer", "Success", "Warning", "LatencyGood", "LatencyFair", "LatencyPoor", "Host"].map((k) => `            <SolidColorBrush x:Key="Kino${k}Brush" Color="{ThemeResource SystemColorHighlightColor}" />`).join("\n")}
        </ResourceDictionary>
    </ResourceDictionary.ThemeDictionaries>
</ResourceDictionary>
`;
}

/** Compose colour schemes (Material 3) and Kino's own roles, for the Android client. */
function kotlinColors() {
  // Roles Compose's ColorScheme takes; the fixed roles and Kino's own go in KinoExtraColors.
  const schemeRoles = ROLES.filter((r) => !/Fixed|^shadow$/.test(r));
  const extraRoles = [...ROLES.filter((r) => /Fixed/.test(r)), ...Object.keys(kino.dark)];
  const c = (h) => `Color(0xFF${h.slice(1).toUpperCase()})`;
  const scheme = (fn, cs) => `${fn}(\n${schemeRoles.map((r) => `    ${r} = ${c(cs[r])},`).join("\n")}\n    surfaceTint = ${c(cs.primary)},\n)`;
  const extra = (cs) => `KinoExtraColors(\n${extraRoles.map((r) => `    ${r} = ${c(cs[r])},`).join("\n")}\n)`;
  return `// Generated by kino/design/build.mjs from the original Kino's colours (Material 3, TonalSpot). Don't edit.
package me.sriharan.kino.ui.theme

import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Immutable
import androidx.compose.ui.graphics.Color

/** Roles outside Compose's ColorScheme: Material's fixed roles and Kino's status colours (never colour alone). */
@Immutable
data class KinoExtraColors(
${extraRoles.map((r) => `    val ${r}: Color,`).join("\n")}
)

/** Dark is the default theme (the original's "Violet"). */
val KinoDarkColors = ${scheme("darkColorScheme", tokens.color.dark)}

/** The light theme (the original's "Daylight"). */
val KinoLightColors = ${scheme("lightColorScheme", tokens.color.light)}

val KinoDarkExtraColors = ${extra(tokens.color.dark)}

val KinoLightExtraColors = ${extra(tokens.color.light)}
`;
}

// ---- Icons ----------------------------------------------------------------------------------------------------------

const logo = readFileSync(join(repo, "site/branding/kino-logo.svg"), "utf8");

/** The logo's shapes, read from the SVG: the mark (even-odd, with the play cut out), the gap ring and the dot. */
function logoShapes() {
  const mark = /<path fill="(#[0-9A-F]{6})" fill-rule="evenodd" d="([^"]+)"/i.exec(logo);
  const gap = /<circle cx="([\d.]+)" cy="([\d.]+)" r="([\d.]+)" fill="(#[0-9A-F]{6})"/i.exec(logo);
  const dot = /<path fill="(#[0-9A-F]{6})" d="([^"]+)"/i.exec(logo.slice(logo.indexOf("<circle")));
  const ground = /<rect[^>]*fill="(#[0-9A-F]{6})"/i.exec(logo);
  if (!mark || !gap || !dot || !ground) throw new Error("kino-logo.svg: unexpected shape");
  const [cx, cy, r] = [Number(gap[1]), Number(gap[2]), Number(gap[3])];
  return {
    ground: ground[1],
    mark: { fill: mark[1], d: mark[2] },
    gap: { fill: gap[4], d: `M${cx - r},${cy}a${r},${r} 0 1,1 ${2 * r},0a${r},${r} 0 1,1 ${-2 * r},0Z` },
    dot: { fill: dot[1], d: dot[2] },
  };
}

/** Android VectorDrawables: the adaptive icon's foreground and monochrome layers, and the full logo for the UI. */
function androidIcons() {
  const s = logoShapes();
  const head = (size) =>
    `<?xml version="1.0" encoding="utf-8"?>\n<!-- Generated by kino/design/build.mjs from site/branding/kino-logo.svg. Don't edit. -->\n<vector xmlns:android="http://schemas.android.com/apk/res/android" xmlns:tools="http://schemas.android.com/tools"\n    tools:ignore="VectorPath" android:width="${size}dp" android:height="${size}dp" android:viewportWidth="256" android:viewportHeight="256">\n`;
  const p = (fill, d, evenOdd = false) =>
    `    <path android:fillColor="${fill}"${evenOdd ? ' android:fillType="evenOdd"' : ""} android:pathData="${d}" />\n`;
  // The adaptive icon is 108 dp with a 66 dp safe circle: the mark (about 224 of 256 units wide) is scaled to fit it.
  const group = (body) => `    <group android:scaleX="0.6" android:scaleY="0.6" android:pivotX="128" android:pivotY="128">\n${body.replace(/^/gm, "    ")}    </group>\n`;
  const foreground = head(108) + group(p(s.mark.fill, s.mark.d, true) + p(s.gap.fill, s.gap.d) + p(s.dot.fill, s.dot.d)) + "</vector>\n";
  // Themed icons (Android 13+) use only the shape: the mark and the dot, one colour.
  const monochrome = head(108) + group(p("#FFFFFFFF", s.mark.d, true) + p("#FFFFFFFF", s.dot.d)) + "</vector>\n";
  const full =
    head(48) +
    `    <path android:fillColor="${s.ground}" android:pathData="M64,0h128a64,64 0 0,1 64,64v128a64,64 0 0,1 -64,64h-128a64,64 0 0,1 -64,-64v-128a64,64 0 0,1 64,-64Z" />\n` +
    p(s.mark.fill, s.mark.d, true) + p(s.gap.fill, s.gap.d) + p(s.dot.fill, s.dot.d) + "</vector>\n";
  const adaptive = `<?xml version="1.0" encoding="utf-8"?>\n<!-- Generated by kino/design/build.mjs. Don't edit. -->\n<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n    <background android:drawable="@color/ic_launcher_background" />\n    <foreground android:drawable="@drawable/ic_launcher_foreground" />\n    <monochrome android:drawable="@drawable/ic_launcher_monochrome" />\n</adaptive-icon>\n`;
  const colors = `<?xml version="1.0" encoding="utf-8"?>\n<!-- Generated by kino/design/build.mjs. Don't edit. -->\n<resources>\n    <color name="ic_launcher_background">${s.ground}</color>\n    <color name="kino_ground_dark">${tokens.color.dark.surface}</color>\n    <color name="kino_ground_light">${tokens.color.light.surface}</color>\n</resources>\n`;
  // The status-bar icon (the media notification): the mark and the dot, white, 24 dp, no padding.
  const notification = head(24) + p("#FFFFFFFF", s.mark.d, true) + p("#FFFFFFFF", s.dot.d) + "</vector>\n";
  return { foreground, monochrome, notification, full, adaptive, colors };
}
const png = (size, svg = logo) => Buffer.from(new Resvg(svg, { fitTo: { mode: "width", value: size } }).render().asPng());
/** A Windows .ico with PNG frames (Vista and later read them). */
function ico(sizes) {
  const frames = sizes.map((s) => png(s));
  const header = Buffer.alloc(6 + 16 * sizes.length);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);
  let offset = header.length;
  sizes.forEach((s, i) => {
    const e = 6 + 16 * i;
    header.writeUInt8(s >= 256 ? 0 : s, e);
    header.writeUInt8(s >= 256 ? 0 : s, e + 1);
    header.writeUInt16LE(1, e + 4); // planes
    header.writeUInt16LE(32, e + 6); // bits per pixel
    header.writeUInt32LE(frames[i].length, e + 8);
    header.writeUInt32LE(offset, e + 12);
    offset += frames[i].length;
  });
  return Buffer.concat([header, ...frames]);
}

emit(join(here, "tokens.json"), JSON.stringify(tokens, null, 2) + "\n");
if (existsSync(web)) {
  // Lower-case hex, as the web repo's formatter (Prettier) writes it, so a format there doesn't make this stale.
  emit(join(web, "src/ui/tokens.css"), css().replace(/#[0-9A-F]{3,8}\b/g, (h) => h.toLowerCase()));
  emit(join(web, "public/favicon.svg"), logo);
  emit(join(web, "public/kino.png"), png(512));
  emit(join(web, "public/apple-touch-icon.png"), png(180));
  emit(join(web, "public/favicon.ico"), ico([16, 32, 48]));
  // Lexend (SIL Open Font Licence), the latin subset the website uses.
  emit(join(web, "src/ui/fonts/lexend-latin-var.woff2"), readFileSync(join(repo, "site/src/fonts/lexend-latin-var.woff2")));
}
if (existsSync(win)) {
  emit(join(win, "src/Kino.App/Themes/KinoColors.xaml"), xaml());
  emit(join(win, "src/Kino.App/Assets/Kino.ico"), ico([16, 20, 24, 32, 40, 48, 64, 256]));
  emit(join(win, "src/Kino.App/Assets/Kino.png"), png(256));
}
if (existsSync(android)) {
  const res = join(android, "app/src/main/res");
  emit(join(android, "app/src/main/kotlin/me/sriharan/kino/ui/theme/KinoColors.kt"), kotlinColors());
  const icons = androidIcons();
  emit(join(res, "drawable/ic_launcher_foreground.xml"), icons.foreground);
  emit(join(res, "drawable/ic_launcher_monochrome.xml"), icons.monochrome);
  emit(join(res, "drawable/ic_notification.xml"), icons.notification);
  emit(join(res, "drawable/kino_logo.xml"), icons.full);
  // -v26 although the minimum is Android 8 (API 26): AAPT2 doesn't take an adaptive icon from mipmap-anydpi alone.
  emit(join(res, "mipmap-anydpi-v26/ic_launcher.xml"), icons.adaptive);
  emit(join(res, "values/kino_colors.xml"), icons.colors);
  // Lexend (SIL Open Font Licence), the original Kino's typeface; a variable font, read by Compose on Android 8+.
  emit(join(res, "font/lexend.ttf"), readFileSync(join(repo, "site/branding/Lexend_variable.ttf")));
}
if (check && stale) {
  console.log(`${stale} generated file(s) out of date: run npm run build in design/`);
  process.exitCode = 1;
}
