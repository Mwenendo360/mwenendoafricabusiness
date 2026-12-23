import { describe, expect, it } from "vitest";
import { planShelves } from "./front-page";

const s = (id: string) => ({ id });

describe("A story appears only once on the front page", () => {
  it("The lead story is not repeated in its own section's shelf", () => {
    const out = planShelves(
      [s("lead")],
      [{ key: "economy", take: 3, items: [s("lead"), s("a"), s("b"), s("c")] }],
    );
    expect(out["economy"]?.map((p) => p.id)).toEqual(["a", "b", "c"]);
  });

  it("A story shown in the Analysis shelf is not shown again in its section's shelf below", () => {
    const out = planShelves(
      [],
      [
        { key: "analysis", take: 4, items: [s("x"), s("y")] },
        { key: "markets", take: 3, items: [s("x"), s("m1"), s("y"), s("m2")] },
      ],
    );
    expect(out["analysis"]?.map((p) => p.id)).toEqual(["x", "y"]);
    expect(out["markets"]?.map((p) => p.id)).toEqual(["m1", "m2"]);
  });

  it("A shelf whose stories are all shown higher up comes back empty, so the page leaves it out", () => {
    const out = planShelves(
      [s("lead"), s("second")],
      [{ key: "breaking", take: 4, items: [s("lead"), s("second")] }],
    );
    expect(out["breaking"]).toEqual([]);
  });
});
