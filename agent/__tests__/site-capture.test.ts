import { describe, expect, it } from "vitest";
import { pageSlug, pagesFromText } from "../capture/site.js";

describe("site capture (C16) — what to capture", () => {
  it("reads `capture: /a, /b` from a topic description", () => {
    expect(pagesFromText("Show the week view.\ncapture: /week, /year /settings")).toEqual(["/week", "/year", "/settings"]);
    expect(pagesFromText("Capture: https://app.example.com/plan")).toEqual(["https://app.example.com/plan"]);
    expect(pagesFromText("no directive here")).toBeNull();
    expect(pagesFromText(null)).toBeNull();
  });
  it("turns paths into file-safe slugs", () => {
    expect(pageSlug("https://app.example.com/")).toBe("home");
    expect(pageSlug("/week/2026-11")).toBe("week-2026-11");
    expect(pageSlug("https://app.example.com/Plan/Year?x=1")).toBe("plan-year-x-1");
  });
});
