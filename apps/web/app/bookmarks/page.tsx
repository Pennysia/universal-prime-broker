import type { Metadata } from "next";
import { BookmarksView } from "../../components/pages/BookmarksView";

export const metadata: Metadata = {
  title: "Watchlist · Pennysia",
  description: "Reviewed Solana tokens you have bookmarked, stored locally in this browser.",
  robots: { index: false, follow: false },
};

export default function BookmarksPage() {
  return (
    <main id="main" tabIndex={-1}>
      <BookmarksView />
    </main>
  );
}
