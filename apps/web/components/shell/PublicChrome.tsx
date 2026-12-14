"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

export interface PublicChromeProps {
  readonly header: ReactNode;
  readonly footer: ReactNode;
  readonly children: ReactNode;
}

/**
 * Renders the public Pennysia navbar, market ticker, and footer on user-facing routes,
 * while letting `/admin` and its sub-pages render inside their own dedicated operator shell.
 */
export function PublicChrome({ header, footer, children }: PublicChromeProps) {
  const pathname = usePathname();
  if (pathname !== null && (pathname === "/admin" || pathname.startsWith("/admin/"))) {
    return <>{children}</>;
  }
  return (
    <>
      {header}
      {children}
      {footer}
    </>
  );
}
