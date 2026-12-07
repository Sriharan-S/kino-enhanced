# Kino design (Phase 23)

The design language every Kino client follows. Decisions by the owner, 2026-12-04:

- **Brand: the original Kino's** ([github.com/Sriharan-S/kino](https://github.com/Sriharan-S/kino)): its logo, its
  colours and its typeface. This replaces the "Sky & stars" palette first proposed in the roadmap (C-23.3.1).
- **Web: redesign and relayout in Material 3 Expressive** ([m3.material.io](https://m3.material.io)), as the original
  Kino and the website already are.
- **Windows: relayout only.** Native WinUI (Fluent) controls stay; the original's colours become the accent and the
  brand brushes, and its logo the app icon.

## What is here

| File | What |
|---|---|
| `build.mjs` | Generates everything below from the original's seeds and logo. `npm install && npm run build`; `npm run check` fails if a generated file is out of date. |
| `tokens.json` | The tokens: colour roles (dark and light), tonal palettes, shape, motion, type scale, spacing, state layers. Generated. |
| Web `src/ui/tokens.css` | The same as CSS custom properties (`--md-sys-color-*`, `--md-sys-shape-corner-*`, `--md-sys-motion-*`, `--md-sys-typescale-*`). |
| Windows `src/Kino.App/Themes/KinoColors.xaml` | The WinUI accent ramp (`SystemAccentColor*`) and Kino brushes per theme. |
| Android `app/src/main/kotlin/me/sriharan/kino/ui/theme/KinoColors.kt` | Compose colour schemes (dark and light, every Material 3 role) and `KinoExtraColors` (fixed roles, Kino's status colours). |
| Android `app/src/main/res` | The adaptive launcher icon (`ic_launcher_foreground`, `ic_launcher_monochrome` for themed icons, background colour), the logo as a VectorDrawable (`kino_logo`), the window colours, and Lexend (`font/lexend.ttf`). |
| Icons | Web `favicon.svg`, `favicon.ico`, `kino.png`, `apple-touch-icon.png`; Windows `Assets/Kino.ico` (16 to 256) and `Kino.png`; Android VectorDrawables, all from `site/branding/kino-logo.svg`. |

## Brand (from the original Kino)

- **Logo:** a soft nine-lobed "cookie" from the Material 3 Expressive shape family, a rounded play button cut out of
  it, a small live dot on its shoulder. App icon colours: mark `#6750A4`, dot `#FF8A65`, ground `#EADDFF`. In the app
  the mark takes the theme: cookie in primary, dot in tertiary. Source: the original's `art/kino_logo.md`,
  `docs/branding/kino-logo.svg` (the same file as `site/branding/kino-logo.svg` here).
- **Colours, "Trinity":** three seeds, ultraviolet `#9879EF`, orchid `#C331D8`, coral `#D86B75` (the original's logo
  gradient stops at 25%, 55% and 88%; the original's `buildSrc/AppConfig.kt`). The scheme is Material's **TonalSpot** from those
  seeds (spec 2021, contrast 0), as the original builds it with materialkolor (`app/theme/BuiltinThemes.kt`,
  `SaveableTheme.kt`): primary from the ultraviolet hue at chroma 36, secondary and tertiary from the orchid and coral
  seeds as whole colours, neutrals from the primary hue (chroma 6 and 8). The result matches the website's palette
  (`site/index.html`: surface `#141218`, primary `#CFBDFF` there and `#CFBDFE` here, orchid container `#7C008D`, coral `#FFB2B7`).
- **Themes:** dark is the default (the original's "Violet"); light is the original's "Daylight". The web follows the
  system unless the person chooses; Windows follows the Windows theme.
- **No gradients** (owner, 2026-12-07): the original's gradient isn't used. The play button, the seek bar's played
  part and the main actions are flat primary (secondary where a second accent is needed); scrims over video are flat.
- **Status colours** (Kino's, outside Material's set): ready / in sync green `#6ECB5A` (from the original), warning
  amber, problem red (Material's error). Never colour alone (C-23.3.1 AC 3).
- **Typeface: Lexend** (variable) on the web, as the original and the website use it (`site/branding/Lexend_variable.ttf`).
  Windows keeps Segoe UI Variable, the native font.

## Material 3 Expressive, as used here (read on m3.material.io, 2026-12-04)

| Topic | Values | Source |
|---|---|---|
| Corner radius scale | none 0, extra small 4, small 8, medium 12, large 16, large increased 20, extra large 28, extra large increased 32, extra extra large 48, full | /styles/shape/corner-radius-scale |
| Springs as curves (web) | expressive fast spatial `cubic-bezier(.42,1.67,.21,.90)` 350 ms; default spatial `(.38,1.21,.22,1)` 500 ms; slow spatial `(.39,1.29,.35,.98)` 650 ms; fast effects `(.31,.94,.34,1)` 150 ms; default effects `(.34,.80,.34,1)` 200 ms; slow effects `(.34,.88,.34,1)` 300 ms | /styles/motion/overview/specs |
| Buttons | sizes XS, S (default), M, L, XL; round (default) or square; square corners 12/12/16/28/28, pressed corners 8/8/12/16/16 (the press morphs the shape); small button padding 16 recommended | /components/buttons/specs |
| Button groups | standard: gaps XS 18, S 12, M–XL 8; connected: 2 dp gaps, inner corners XS 4, S 8, M 8, L 16, XL 20; 48 dp targets | /components/button-groups/specs |
| Toolbars | 64 high, centre-aligned, 16 minimum outside padding, 8 between items | /components/toolbars/specs |
| Sliders | track heights XS 16, S 24, M 40, L 56, XL 96; handle 4 wide, 44/44/52/68/108 high; track corners 8/8/12/16/28 | /components/sliders/specs |
| Type scale | 15 baseline and 15 emphasized styles, Display Large to Label Small; emphasized = higher weight, for selection and emphasis | /styles/typography/type-scale-tokens |
| Colour roles | primary, secondary, tertiary and their containers, surface container lowest to highest, fixed roles | /styles/color/roles |

Some token tables on m3.material.io are collapsed and weren't read; where a value isn't in the table above, Kino
uses Material's published baseline (type sizes, state-layer opacities 8/10/10/16%, disabled 38% and 12%).

## The original's player, for reference

Dark; the room name in a pill at the top centre (status dot, lock, name, viewer count); on desktop a side panel on the
right driven by a vertical icon rail (settings, playlist, people, lock, picture-in-picture, share, theme, leave); chat
over the video at the top left; a large square-rounded play button with the gradient in the middle; ±10 s and a custom
skip as tonal buttons under it; at the bottom "Ready", the times and a gradient seek bar with chapter ticks, and a big
gradient "add" button. Screenshots: the original's `art/screenshots`.
