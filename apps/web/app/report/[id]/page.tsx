import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ReportScreen } from "../../../components/report/ReportScreen";
import { isReportId } from "../../../lib/report/ids";

export const metadata: Metadata = {
  title: "Fill Report · Pennysia",
  description: "Per-swap execution audit with historical market references and itemized fees.",
};

/** One report, polled from the API while it runs. */
export default async function ReportIdPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isReportId(id)) notFound();
  return <ReportScreen key={id} reportId={id} />;
}
