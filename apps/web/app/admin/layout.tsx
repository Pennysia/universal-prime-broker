import type { Metadata } from "next";
import type { ReactNode } from "react";
import { AdminShell } from "../../components/admin/AdminShell";

export const metadata: Metadata = {
  title: "Ops Console · Pennysia",
  description:
    "Protected operator console for live integration controls, execution policy rules, system health, and audit log.",
  robots: {
    index: false,
    follow: false,
  },
};

export default function AdminLayout({ children }: { readonly children: ReactNode }) {
  return <AdminShell>{children}</AdminShell>;
}
