/**
 * Light/dark theme preference persisted as a first-party cookie (`upb_theme`) and reflected on
 * `<html data-theme="...">` so server-rendered HTML matches the visitor's pick with no flash.
 */
export type Theme = "light" | "dark";

export const THEME_COOKIE = "upb_theme";
export const THEME_MAX_AGE = 60 * 60 * 24 * 365;

export function parseTheme(raw: string | null | undefined): Theme | null {
  if (raw === "light" || raw === "dark") return raw;
  return null;
}

export function resolveTheme(explicit: string | null | undefined, prefersDark: boolean): Theme {
  return parseTheme(explicit) ?? (prefersDark ? "dark" : "light");
}

export function oppositeTheme(theme: Theme): Theme {
  return theme === "dark" ? "light" : "dark";
}
