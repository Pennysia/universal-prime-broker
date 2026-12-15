import { describe, expect, it } from "vitest";
import { markup } from "../lib/ui/testing";
import ErrorPage from "./error";
import NotFound from "./not-found";

describe("status pages", () => {
  it("renders a minimal canvas-native dot-matrix 404 page with zero inline styles", () => {
    const html = markup(<NotFound />);
    expect(html).not.toMatch(/\bstyle\s*=/);
    expect(html).toContain('aria-label="404"');
    expect(html).toContain("<svg");
    expect(html).toContain("Page not found");
    expect(html).toContain('href="/"');
    expect(html).toContain('href="/explore"');
    expect(html).not.toContain("Go to Report");
  });

  it("renders a minimal dot-matrix error page with optional digest", () => {
    const err = Object.assign(new Error("boom"), { digest: "err-42" });
    const html = markup(<ErrorPage error={err} reset={() => undefined} />);
    expect(html).not.toMatch(/\bstyle\s*=/);
    expect(html).toContain('role="alert"');
    expect(html).toContain('aria-label="500"');
    expect(html).toContain("Something went wrong");
    expect(html).toContain("err-42");
    expect(html).toContain("Try again");
    expect(html).toContain("Back home");
  });
});
