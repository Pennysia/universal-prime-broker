import { ReportStart } from "../../components/report/ReportStart";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** Starts a report; ?wallet= prefills the form (a connected wallet links here with it). */
export default async function ReportPage({ searchParams }: { searchParams: SearchParams }) {
  const wallet = (await searchParams)["wallet"];
  const initial = typeof wallet === "string" ? wallet.trim().slice(0, 64) : "";
  return (
    <main>
      <h1>Report</h1>
      <ReportStart initial={initial} />
    </main>
  );
}
