import { redirect } from "next/navigation";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function ScreenerPage({ searchParams }: { searchParams?: SearchParams }) {
  const params = searchParams ? await searchParams : {};
  const qs = new URLSearchParams();
  const rawTab = Array.isArray(params["tab"]) ? params["tab"][0] : params["tab"];
  const view = rawTab === "tokens" ? "universe" : rawTab === "log" ? "log" : "pools";
  qs.set("view", view);

  for (const [key, val] of Object.entries(params)) {
    if (key === "tab" || key === "view" || val === undefined) continue;
    const first = Array.isArray(val) ? val[0] : val;
    if (first !== undefined && first !== "") qs.set(key, first);
  }

  redirect(`/explore?${qs.toString()}`);
}
