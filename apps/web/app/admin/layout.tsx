import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Admin Console · Pennysia",
  description:
    "Protected operator console for live integration controls, execution policy rules, system health, and audit log.",
  robots: {
    index: false,
    follow: false,
  },
};

export default function AdminLayout({ children }: { readonly children: ReactNode }) {
  return children;
}
