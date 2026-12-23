import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  answers: [] as unknown[],
  prompts: [] as Array<{ system: string; user: string }>,
  post: {} as Record<string, unknown>,
  admin: true,
}));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    const b = {
      middleware: () => b,
      inputValidator: () => b,
      handler: (h: (v: unknown) => unknown) => (data: unknown) =>
        h({ data, context: { userId: "editor" } }),
    };
    return b;
  },
}));
vi.mock("@/lib/firebase/auth-middleware", () => ({ requireFirebaseAuth: {} }));
vi.mock("./admin.server", () => ({
  assertAdmin: async () => {
    if (!state.admin) throw new Error("Forbidden");
    return {
      from: (table: string) => {
        const q = {
          select: () => q,
          eq: () => q,
          maybeSingle: async () => ({
            data:
              table === "news_posts"
                ? state.post
                : { id: ROW, post_id: "story", headline: "Story" },
          }),
        };
        return q;
      },
    };
  },
}));
vi.mock("./ai.server", () => ({
  aiJsonOptional: vi.fn(async (opts: { system: string; user: string }) => {
    state.prompts.push({ system: opts.system, user: opts.user });
    return state.answers.shift() ?? null;
  }),
}));

import { rewriteQueueVideoScript } from "./video-script.functions";

const ROW = "11111111-1111-4111-8111-111111111111";
const ARTICLE = {
  title: "EPRA Raises Power Charge by KSh 4.56 a Unit",
  excerpt:
    "The Energy and Petroleum Regulatory Authority has added KSh 4.56 to every unit of electricity from December.\nThe regulator says a weaker shilling and costlier fuel pushed up the cost of generating power.\nHouseholds using 100 units a month will pay KSh 456 more.",
  body: "The Energy and Petroleum Regulatory Authority has added KSh 4.56 to every unit of electricity from December, the regulator said in a notice on Monday.\n\nThe regulator says a weaker shilling and costlier fuel pushed up the cost of generating power at thermal plants.\n\nHouseholds using 100 units a month will pay KSh 456 more, according to the notice.",
};
const good = {
  label: "POWER BILLS JUMP",
  headline: "Your power bill is about to jump",
  beats: [
    {
      title: "A heavier bill",
      subtitle: "A new charge from December",
      script: "Your power bill is about to jump. And it has nothing to do with how much you use.",
      visual: "A woman reading a paper electricity bill at her kitchen table in a Nairobi flat",
    },
    {
      title: "KSh 4.56 a unit",
      subtitle: "EPRA's new charge",
      script:
        "Here is what changed. From December, the energy regulator is putting KSh 4.56 on top of each unit you buy.",
      visual: "A hand loading tokens into a prepaid electricity meter on a wall",
    },
    {
      title: "The reason",
      subtitle: "A weaker shilling, costlier fuel",
      script:
        "So what is behind it? The shilling slipped and fuel got dearer, and power plants pass that on.",
      visual: "A fuel tanker unloading at a thermal power plant",
    },
    {
      title: "What it costs you",
      subtitle: "KSh 456 more on 100 units",
      script:
        "Burn through 100 units in a month and that is KSh 456 extra. The question now is how long the charge stays.",
      visual: "A shopkeeper switching off a fridge in a small kiosk at dusk",
    },
  ],
};
const rewrite = (length = "short") => rewriteQueueVideoScript({ id: ROW, length } as never);

describe("Video scripts are rewritten for video and never copied from the article", () => {
  beforeEach(() => {
    state.answers = [];
    state.prompts = [];
    state.post = ARTICLE;
    state.admin = true;
  });

  it("An editor asking for a rewrite receives a script told in new words, with a title and subtitle for every beat", async () => {
    state.answers = [good];
    const result = await rewrite();
    expect(result).toMatchObject({ ok: true, headline: "Your power bill is about to jump" });
    if (!result.ok) throw new Error(result.message);
    expect(result.beats).toHaveLength(4);
    expect(result.beats[0]).toMatchObject({
      title: "A heavier bill",
      headline: "A new charge from December",
      explainer: good.beats[0]!.script,
    });
  });
  it("An editor is not given a rewrite whose beat repeats an article sentence word for word", async () => {
    const copied = {
      ...good,
      beats: [
        good.beats[0]!,
        {
          title: "The charge",
          subtitle: "From December",
          script:
            "The Energy and Petroleum Regulatory Authority has added KSh 4.56 to every unit of electricity from December.",
        },
        good.beats[2]!,
        good.beats[3]!,
      ],
    };
    state.answers = [copied, copied];
    const result = await rewrite();
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toMatch(/lifts its wording from the article/);
  });
  it("An editor is not given a rewrite that states a figure the article never gives", async () => {
    const invented = {
      ...good,
      beats: [
        ...good.beats.slice(0, 3),
        {
          title: "What it costs you",
          subtitle: "KSh 900 more",
          script:
            "For a busy home that is about KSh 900 extra each month. The question now is how long the charge stays.",
        },
      ],
    };
    state.answers = [invented, invented];
    const result = await rewrite();
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toMatch(/figure the article does not: 900/);
  });
  it("An editor is not given a rewrite that opens on a greeting instead of a hook", async () => {
    const greeting = {
      ...good,
      beats: [
        {
          title: "Welcome",
          subtitle: "Mwenendo TV",
          script: "Welcome to Mwenendo TV, where we look at the stories that move your money.",
        },
        ...good.beats.slice(1),
      ],
    };
    state.answers = [greeting, greeting];
    const result = await rewrite();
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toMatch(/greeting or a stock phrase/);
  });
  it("An editor is not given a rewrite whose opening sentence takes longer than the three-second hook budget", async () => {
    const slow = {
      ...good,
      beats: [
        {
          ...good.beats[0]!,
          script:
            "Your next power bill is about to get heavier, and it has nothing to do with how much you use.",
        },
        ...good.beats.slice(1),
      ],
    };
    state.answers = [slow, slow];
    const result = await rewrite();
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toMatch(/three-second hook/);
  });
  it("An editor asking for a short reel has the writer briefed on countdown timing and retention before generation", async () => {
    state.answers = [good];
    await rewrite();
    expect(state.prompts[0]?.system).toContain("0-3 seconds");
    expect(state.prompts[0]?.system).toContain("3-10 seconds");
    expect(state.prompts[0]?.system).toContain("10-25 seconds");
    expect(state.prompts[0]?.system).toContain("25-35 seconds");
    expect(state.prompts[0]?.system).toContain("35-40 seconds");
    expect(state.prompts[0]?.system).toContain("every 2-3 seconds");
    expect(state.prompts[0]?.user).toContain("Timing budget: 0-3 seconds");
  });
  it("An editor is not given a rewrite that ends by asking viewers to follow or subscribe", async () => {
    const signOff = {
      ...good,
      beats: [
        ...good.beats.slice(0, 3),
        {
          title: "What it costs you",
          subtitle: "KSh 456 more on 100 units",
          script:
            "That is KSh 456 extra on 100 units. Follow us for more business news and subscribe to the channel.",
        },
      ],
    };
    state.answers = [signOff, signOff];
    const result = await rewrite();
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toMatch(/sign-off/);
  });
  it("An editor still gets a script when the first attempt copies the article and the second is rewritten", async () => {
    const copied = {
      ...good,
      beats: [
        {
          title: "The charge",
          subtitle: "From December",
          script:
            "Households using 100 units a month will pay KSh 456 more, according to the notice.",
        },
        ...good.beats.slice(1),
      ],
    };
    state.answers = [copied, good];
    const result = await rewrite();
    expect(result.ok).toBe(true);
    expect(state.prompts[1]?.user).toMatch(/refused/);
  });
  it("An editor choosing the four-minute feature has the writer asked for a longer script than the short reel", async () => {
    state.answers = [good];
    await rewrite("short");
    state.answers = [good];
    await rewrite("feature");
    expect(state.prompts[0]?.user).toMatch(/60 to 85 spoken words/);
    expect(state.prompts[1]?.user).toMatch(/520 to 620 spoken words/);
    expect(state.prompts[1]?.user).toContain(
      "do not squeeze an explainer or feature into 40 seconds",
    );
  });
  it("An editor rewriting a story about a death has the writer told to use no wit", async () => {
    state.post = {
      ...ARTICLE,
      title: "Veteran Investor Dies Aged 95, Leaving a KSh 4.56 Charge Dispute Unresolved",
    };
    state.answers = [good];
    await rewrite();
    expect(state.prompts[0]?.user).toMatch(/serious story/);
    expect(state.prompts[0]?.user).toMatch(/no wit/);
  });
  it("An editor's script is left alone when the script writer is unavailable", async () => {
    state.answers = [];
    const result = await rewrite();
    expect(result).toMatchObject({ ok: false });
    if (!result.ok) expect(result.message).toMatch(/has not been changed/);
  });
  it("A person without editing rights cannot have a video script rewritten", async () => {
    state.admin = false;
    state.answers = [good];
    await expect(rewrite()).rejects.toThrow();
    expect(state.prompts).toHaveLength(0);
  });
});

describe("A video's label is punchy and about the story, never a generic section name", () => {
  beforeEach(() => {
    state.answers = [];
    state.prompts = [];
    state.post = ARTICLE;
    state.admin = true;
  });

  it("An editor asking for a rewrite receives a short label about the story itself", async () => {
    state.answers = [good];
    const result = await rewrite();
    expect(result).toMatchObject({ ok: true, label: "POWER BILLS JUMP" });
  });
  it("An editor is not given a rewrite labelled with a section name such as Analysis", async () => {
    const generic = { ...good, label: "ANALYSIS" };
    state.answers = [generic, generic];
    const result = await rewrite();
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toMatch(/label/i);
  });
  it("An editor is not given a rewrite whose label runs past four words", async () => {
    const long = { ...good, label: "POWER BILLS ARE GOING TO JUMP AGAIN" };
    state.answers = [long, long];
    const result = await rewrite();
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toMatch(/label/i);
  });
  it("An editor whose first rewrite carried a generic label receives the corrected one from the second attempt", async () => {
    state.answers = [{ ...good, label: "ECONOMY WATCH" }, good];
    const result = await rewrite();
    expect(result).toMatchObject({ ok: true, label: "POWER BILLS JUMP" });
    expect(state.prompts[1]?.user).toMatch(/label/i);
  });
});

describe("Generated scene pictures show what the narrator is saying in that scene", () => {
  beforeEach(() => {
    state.answers = [];
    state.prompts = [];
    state.post = ARTICLE;
    state.admin = true;
  });

  it("An editor asking for a rewrite receives a picture brief for every beat", async () => {
    state.answers = [good];
    const result = await rewrite();
    if (!result.ok) throw new Error(result.message);
    expect(result.beats.map((beat) => beat.visual)).toEqual(good.beats.map((beat) => beat.visual));
  });
});
