const HEX = /^#[0-9a-f]{6}$/i;

/**
 * Blend `color` toward `to` by `amount` (0..1). Two #rrggbb colours are mixed in JS, exactly
 * as Kit does; anything else (var(--fu-accent), rgb(), oklch()) becomes a CSS color-mix().
 */
export function mix(color: string, amount: number, to = "#ffffff") {
  if (!HEX.test(color) || !HEX.test(to)) {
    return "color-mix(in srgb, " + color + ", " + to + " " + Math.round(amount * 1000) / 10 + "%)";
  }
  const p = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const a = p(color);
  const b = p(to);
  return "#" + a.map((v, i) => Math.round(v + (b[i]! - v) * amount).toString(16).padStart(2, "0")).join("");
}

/** `color` at `opacity` (0..1). A #rrggbb colour gets an alpha byte (Kit's "#rrggbb66" idiom). */
export function alpha(color: string, opacity: number) {
  if (HEX.test(color)) {
    return color + Math.round(Math.min(1, Math.max(0, opacity)) * 255).toString(16).padStart(2, "0");
  }
  return "color-mix(in srgb, " + color + " " + Math.round(opacity * 1000) / 10 + "%, transparent)";
}

/** Soft tint of a colour as CSS: fades toward --fu-mix (white in light mode, the card in dark), so pale
 *  tracks and tint bars stay pale-on-light and dim-on-dark. Same result as mix(hex, amount) in light mode. */
export function soft(color: string, amount: number) {
  return "color-mix(in srgb, " + color + ", var(--fu-mix, #ffffff) " + Math.round(amount * 1000) / 10 + "%)";
}
