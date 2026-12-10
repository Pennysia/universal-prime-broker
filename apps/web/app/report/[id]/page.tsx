import { notFound } from "next/navigation";
import { ReportScreen } from "../../../components/report/ReportScreen";
import { isReportId } from "../../../lib/report/ids";

/** One report, polled from the API while it runs. */
export default async function ReportIdPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isReportId(id)) notFound();
  return <ReportScreen key={id} reportId={id} />;
}
