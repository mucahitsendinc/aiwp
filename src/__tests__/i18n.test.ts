import { describe, expect, it } from "vitest";
import en from "../locales/en.json";

describe("locales", () => {
  it("has no empty English translations", () => {
    const empty = Object.entries(en as Record<string, string>).filter(([, v]) => !String(v).trim());
    expect(empty).toEqual([]);
  });
  it("keeps {n} placeholders consistent between source and translation", () => {
    const bad = Object.entries(en as Record<string, string>).filter(([k, v]) => {
      const a = (k.match(/\{\d+\}/g) || []).sort().join(","), b = (String(v).match(/\{\d+\}/g) || []).sort().join(",");
      return a !== b;
    }).map(([k]) => k);
    expect(bad).toEqual([]);
  });
});
