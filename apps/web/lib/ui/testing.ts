/**
 * Test helpers for components rendered with renderToStaticMarkup. CSS Module class names are
 * hashed, so structure tests compare markup with class attributes removed.
 */
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

export function markup(node: ReactNode): string {
  return renderToStaticMarkup(node);
}

/** The markup without class attributes: structure and text only. */
export function structure(node: ReactNode): string {
  return markup(node).replace(/ class="[^"]*"/g, "");
}
