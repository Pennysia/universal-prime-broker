import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HapticFeedback } from "../../components/shell/HapticFeedback";
import {
  classifyHapticTarget,
  HAPTIC_COOLDOWN_MS,
  HAPTIC_PATTERNS,
  registerIosSwitchHaptic,
  resetHapticsForTest,
  triggerHaptic,
} from "./haptics";
import { markup } from "./testing";

function fakeElement(
  tagName: string,
  attrs: Record<string, string> = {},
  parent?: { closest: (sel: string) => Element | null },
): Element {
  const el = {
    tagName: tagName.toUpperCase(),
    hasAttribute: (name: string) => name in attrs,
    getAttribute: (name: string) => attrs[name] ?? null,
    closest: (selector: string): Element | null => {
      if (selector === '[data-haptic="none"]') {
        if (attrs["data-haptic"] === "none") return el;
        return parent ? parent.closest(selector) : null;
      }
      const matchesSelf =
        (tagName.toLowerCase() === "button" && selector.includes("button")) ||
        (tagName.toLowerCase() === "a" && "href" in attrs && selector.includes("a[href]")) ||
        (attrs["role"] !== undefined && selector.includes(`[role="${attrs["role"]}"]`)) ||
        ("data-haptic" in attrs && selector.includes("[data-haptic]"));
      if (matchesSelf) return el;
      return parent ? parent.closest(selector) : null;
    },
  } as unknown as Element;
  return el;
}

describe("classifyHapticTarget", () => {
  it("classifies tabs, switches, toggles, submits, links, and opt-outs accurately", () => {
    expect(classifyHapticTarget(null)).toBeNull();
    expect(classifyHapticTarget(fakeElement("div"))).toBeNull();
    expect(classifyHapticTarget(fakeElement("a", { href: "/markets" }))).toBe("light");
    expect(classifyHapticTarget(fakeElement("button", { type: "button" }))).toBe("light");
    expect(classifyHapticTarget(fakeElement("button", { type: "submit" }))).toBe("medium");
    expect(classifyHapticTarget(fakeElement("button", { role: "tab" }))).toBe("selection");
    expect(classifyHapticTarget(fakeElement("button", { role: "switch" }))).toBe("selection");
    expect(classifyHapticTarget(fakeElement("button", { role: "menuitemcheckbox" }))).toBe(
      "selection",
    );
    expect(classifyHapticTarget(fakeElement("button", { "aria-pressed": "true" }))).toBe(
      "selection",
    );
    expect(classifyHapticTarget(fakeElement("button", { "data-haptic": "success" }))).toBe(
      "success",
    );
    expect(classifyHapticTarget(fakeElement("button", { disabled: "" }))).toBeNull();
    expect(classifyHapticTarget(fakeElement("button", { "aria-disabled": "true" }))).toBeNull();
    expect(classifyHapticTarget(fakeElement("button", { "data-haptic": "none" }))).toBeNull();

    const optOutParent = fakeElement("label", { "data-haptic": "none" });
    const innerInput = fakeElement("input", { type: "checkbox" }, optOutParent);
    expect(classifyHapticTarget(innerInput)).toBeNull();
  });
});

describe("triggerHaptic", () => {
  const originalWindow = globalThis.window;
  const originalNavigator = globalThis.navigator;

  afterEach(() => {
    resetHapticsForTest();
    Object.defineProperty(globalThis, "window", { value: originalWindow, configurable: true });
    Object.defineProperty(globalThis, "navigator", {
      value: originalNavigator,
      configurable: true,
    });
  });

  function installEnv(options: { vibrate?: unknown; reducedMotion?: boolean } = {}) {
    Object.defineProperty(globalThis, "window", {
      value: {
        matchMedia: () => ({ matches: options.reducedMotion === true }),
      },
      configurable: true,
    });
    Object.defineProperty(globalThis, "navigator", {
      value: options.vibrate !== undefined ? { vibrate: options.vibrate } : {},
      configurable: true,
    });
  }

  it("uses navigator.vibrate on supported browsers and enforces cooldown", () => {
    const vibrate = vi.fn(() => true);
    installEnv({ vibrate });

    expect(triggerHaptic("light", 1_000)).toBe(true);
    expect(vibrate).toHaveBeenCalledWith(HAPTIC_PATTERNS.light);

    // Within 24ms cooldown: suppressed.
    expect(triggerHaptic("medium", 1_000 + HAPTIC_COOLDOWN_MS - 1)).toBe(false);
    expect(vibrate).toHaveBeenCalledTimes(1);

    // After cooldown: fires again.
    expect(triggerHaptic("success", 1_000 + HAPTIC_COOLDOWN_MS)).toBe(true);
    expect(vibrate).toHaveBeenLastCalledWith([...(HAPTIC_PATTERNS.success as readonly number[])]);
  });

  it("falls back to the iOS switch haptic trigger when navigator.vibrate is absent", () => {
    installEnv({});
    const iosClick = vi.fn();
    registerIosSwitchHaptic(iosClick);

    expect(triggerHaptic("selection", 2_000)).toBe(true);
    expect(iosClick).toHaveBeenCalledTimes(1);
    expect(iosClick).toHaveBeenLastCalledWith("selection");
    expect(triggerHaptic("light", 2_005)).toBe(false);
    expect(triggerHaptic("light", 2_000 + HAPTIC_COOLDOWN_MS)).toBe(true);
    expect(iosClick).toHaveBeenCalledTimes(2);
    expect(iosClick).toHaveBeenLastCalledWith("light");
  });

  it("suppresses haptics when prefers-reduced-motion is enabled or during SSR", () => {
    const vibrate = vi.fn(() => true);
    installEnv({ vibrate, reducedMotion: true });
    expect(triggerHaptic("light", 3_000)).toBe(false);
    expect(vibrate).not.toHaveBeenCalled();

    Object.defineProperty(globalThis, "window", { value: undefined, configurable: true });
    expect(triggerHaptic("light", 4_000)).toBe(false);
  });
});

describe("HapticFeedback component", () => {
  it("renders an unclipped sibling switch input and label opted out of haptic classification with zero inline styles", () => {
    const html = markup(createElement(HapticFeedback));
    expect(html).toContain('data-haptic="none"');
    expect(html).toContain('type="checkbox"');
    expect(html).toContain('tabindex="-1"');
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain("<label");
    expect(html).toContain('for="upb-ios-haptic-');
    expect(html).not.toMatch(/ style\s*=/);

    const css = readFileSync(
      join(import.meta.dirname, "../../components/shell/HapticFeedback.module.css"),
      "utf8",
    );
    expect(css).toContain("appearance: auto;");
    expect(css).not.toContain("clip: rect(0 0 0 0)");
    expect(css).not.toContain("display: none");
  });
});
