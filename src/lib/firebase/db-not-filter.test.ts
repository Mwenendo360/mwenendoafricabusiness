import { describe, expect, it } from "vitest";
import { matchesNotFilter } from "./db.server";

describe("matchesNotFilter", () => {
  it("excludes values in parenthesised string lists", () => {
    const list = "(dismissed,promoted,published)";
    expect(matchesNotFilter("dismissed", "in", list)).toBe(false);
    expect(matchesNotFilter("promoted", "in", list)).toBe(false);
    expect(matchesNotFilter("published", "in", list)).toBe(false);
    expect(matchesNotFilter("detected", "in", list)).toBe(true);
    expect(matchesNotFilter(undefined, "in", list)).toBe(true);
    expect(matchesNotFilter(null, "in", list)).toBe(true);
  });

  it("handles whitespace and quotes inside parenthesised filter lists", () => {
    const list = "( \"published\", 'rejected', archived )";
    expect(matchesNotFilter("published", "in", list)).toBe(false);
    expect(matchesNotFilter("rejected", "in", list)).toBe(false);
    expect(matchesNotFilter("archived", "in", list)).toBe(false);
    expect(matchesNotFilter("writing", "in", list)).toBe(true);
  });

  it("preserves array, eq, and is null behaviour", () => {
    expect(matchesNotFilter("a", "in", ["a", "b"])).toBe(false);
    expect(matchesNotFilter("c", "in", ["a", "b"])).toBe(true);
    expect(matchesNotFilter("x", "eq", "x")).toBe(false);
    expect(matchesNotFilter("y", "eq", "x")).toBe(true);
    expect(matchesNotFilter(null, "is", null)).toBe(false);
    expect(matchesNotFilter(undefined, "is", null)).toBe(false);
    expect(matchesNotFilter("ok", "is", null)).toBe(true);
  });
});
