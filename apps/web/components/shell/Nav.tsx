"use client";

import { usePathname } from "next/navigation";
import { NavLinks } from "./NavLinks";

/** The navigation, marking the current page. */
export function Nav() {
  return <NavLinks pathname={usePathname()} />;
}
