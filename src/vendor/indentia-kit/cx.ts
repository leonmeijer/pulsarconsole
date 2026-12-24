/**
 * Indentia Kit: cx.
 */

/**
 * Indentia Kit: cx.
 */
export function cx(...parts: Array<string | false | null | undefined>) {
  return parts.filter(Boolean).join(" ");
}
