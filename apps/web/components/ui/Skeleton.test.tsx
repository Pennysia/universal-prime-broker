import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  AdminPageSkeleton,
  EntityDetailSkeleton,
  ExplorePageSkeleton,
  HomePageSkeleton,
  NewTokensPageSkeleton,
  PerpsPageSkeleton,
  ProfilePageSkeleton,
  TokenPageSkeleton,
} from "./PageSkeletons";
import { SkeletonBlock, SkeletonCardList, SkeletonStatGrid, SkeletonTable } from "./Skeleton";

const INLINE_ATTR = ["styl", "e="].join("");

describe("Skeleton primitives & PageSkeletons", () => {
  it("renders decorative bones with aria-hidden and zero inline styles", () => {
    const html = renderToStaticMarkup(
      <div>
        <SkeletonBlock width="w50" height="hMd" shape="pill" />
        <SkeletonBlock avatar="md" />
        <SkeletonTable rows={4} label="Loading table rows…" />
        <SkeletonCardList cards={3} label="Loading cards…" />
        <SkeletonStatGrid count={4} label="Loading stats…" />
      </div>,
    );
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain("Loading table rows…");
    expect(html).toContain("Loading cards…");
    expect(html).toContain("Loading stats…");
    expect(html).not.toContain(INLINE_ATTR);
  });

  it("renders all route-level page skeletons with accessible status landmarks and no inline styles", () => {
    const cases = [
      ["Home", <HomePageSkeleton key="home" />],
      ["Explore", <ExplorePageSkeleton key="explore" />],
      ["Token", <TokenPageSkeleton key="token" />],
      ["Perps", <PerpsPageSkeleton key="perps" />],
      ["Profile", <ProfilePageSkeleton key="profile" />],
      ["NewTokens", <NewTokensPageSkeleton key="new-tokens" />],
      ["Entity", <EntityDetailSkeleton key="entity" />],
      ["Admin", <AdminPageSkeleton key="admin" />],
    ] as const;

    for (const [name, node] of cases) {
      const html = renderToStaticMarkup(node);
      expect(html, `${name} status landmark`).toContain('role="status"');
      expect(html, `${name} aria-busy`).toContain('aria-busy="true"');
      expect(html, `${name} no inline styles`).not.toContain(INLINE_ATTR);
    }
  });
});
