import { describe, expect, it } from "vitest";
import { beatAt, planReel } from "./card-motion";
import {
  applyScriptText,
  reelStory,
  scriptHeadline,
  scriptReadiness,
  scriptText,
  tidyStraps,
} from "./reel-script";

const HEADLINE = "Power bills climb again";
const good = [
  {
    headline: "The main development",
    explainer:
      "EPRA has introduced an additional KSh 4.56 per unit, increasing electricity costs for consumers.",
  },
  {
    headline: "The pressure behind it",
    explainer:
      "The regulator says a weaker shilling and costlier fuel pushed up what power producers are paid.",
  },
  {
    headline: "Closer to home",
    explainer: "A home using 100 units a month will pay about KSh 456 more from the December bill.",
  },
];

describe("A story video is made from one script, with a strap line that changes at each beat", () => {
  it("An editor with a headline, a three-beat script and a strap line on each beat can make the video", () => {
    expect(scriptReadiness(HEADLINE, good)).toBeNull();
  });
  it("An editor with no video headline cannot make the video", () => {
    expect(scriptReadiness(" ", good)).toMatch(/needs a headline/);
  });
  it("A video headline of ten words is accepted", () => {
    expect(
      scriptReadiness("Kenya power regulator announces a brand new additional charge today", good),
    ).toBeNull();
  });
  it("A video headline longer than twelve words is refused", () => {
    expect(
      scriptReadiness(
        "Kenya power regulator announces a brand new additional charge for every single home today",
        good,
      ),
    ).toMatch(/12 words or fewer/);
  });
  it("An editor whose script has only two beats cannot make the video", () => {
    expect(scriptReadiness(HEADLINE, good.slice(0, 2))).toMatch(/at least 3 beats/);
  });
  it("A script of more than 700 words is refused", () => {
    const long = Array.from({ length: 16 }, (_, i) => ({
      headline: `Point ${i + 1}`,
      explainer: `${Array.from({ length: 45 }, (_, w) => `word${i}x${w}`).join(" ")}.`,
    }));
    expect(scriptReadiness(HEADLINE, long)).toMatch(/700 words or fewer/);
  });
  it("A beat that runs to several sentences is accepted, so the script can flow naturally", () => {
    const flowing = {
      headline: "Parliament must decide",
      explainer:
        "But this is only a funding request, not money that State House has already been given. Parliament must examine the proposed costs, assess whether the priorities are justified and scrutinise the supporting details before deciding whether to approve the extra funding.",
    };
    expect(scriptReadiness(HEADLINE, [good[0], good[1], flowing])).toBeNull();
  });
  it("An editor who clears a beat's strap line cannot make the video", () => {
    expect(scriptReadiness(HEADLINE, [good[0], { ...good[1]!, headline: "" }, good[2]])).toMatch(
      /Beat 2 needs a subtitle/,
    );
  });
  it("An editor whose subtitle is the same as the video headline can still make the video", () => {
    expect(
      scriptReadiness(HEADLINE, [
        { ...good[0]!, headline: "POWER BILLS CLIMB AGAIN" },
        good[1],
        good[2],
      ]),
    ).toBeNull();
  });
  it("An editor whose title and subtitle use the same words as the beat's script can still make the video", () => {
    const echo = {
      title: "EPRA introduces an additional KSh 4.56 per unit",
      headline: "Increasing electricity costs for consumers",
      explainer: good[0]!.explainer,
    };
    expect(scriptReadiness(HEADLINE, [echo, good[1], good[2]])).toBeNull();
  });
  it("A subtitle of twelve words is accepted and one longer than fourteen words is refused", () => {
    const twelve = "The regulator says a weaker shilling and costlier fuel are to blame";
    expect(
      scriptReadiness(HEADLINE, [{ ...good[0]!, headline: twelve }, good[1], good[2]]),
    ).toBeNull();
    expect(
      scriptReadiness(HEADLINE, [
        { ...good[0]!, headline: `${twelve} for this latest rise` },
        good[1],
        good[2],
      ]),
    ).toMatch(/Subtitle 1 is too long/);
  });
  it("A beat title longer than twelve words is refused", () => {
    expect(
      scriptReadiness(HEADLINE, [
        {
          ...good[0]!,
          title: "One two three four five six seven eight nine ten eleven twelve thirteen",
        },
        good[1],
        good[2],
      ]),
    ).toMatch(/Title 1 is too long/);
  });
  it("An editor who writes the same line twice cannot make the video", () => {
    expect(scriptReadiness(HEADLINE, [good[0], good[0], good[2], good[1]])).toMatch(
      /repeats an earlier line/,
    );
  });
  it("An editor typing the script as three lines gets three beats, each with a strap line written for it", () => {
    const beats = applyScriptText([], good.map((b) => b.explainer).join("\n"));
    expect(beats.map((b) => b.explainer)).toEqual(good.map((b) => b.explainer));
    expect(beats.every((b) => b.headline.trim().length > 0)).toBe(true);
    expect(new Set(beats.map((b) => b.headline)).size).toBe(3);
    expect(scriptReadiness(HEADLINE, beats)).toBeNull();
  });
  it("A strap line the editor wrote is kept when another line of the script is reworded", () => {
    const mine = [{ ...good[0]!, headline: "EPRA raises the charge" }, good[1]!, good[2]!];
    const next = applyScriptText(
      mine,
      [
        good[0]!.explainer,
        "The regulator blames a weaker shilling and costlier fuel for the rise.",
        good[2]!.explainer,
      ].join("\n"),
    );
    expect(next[0]?.headline).toBe("EPRA raises the charge");
    expect(next[1]?.explainer).toBe(
      "The regulator blames a weaker shilling and costlier fuel for the rise.",
    );
  });
  it("A saved subtitle that copies the video headline is kept as the editor wrote it", () => {
    const [first] = tidyStraps([
      { ...good[0]!, headline: "POWER BILLS CLIMB AGAIN" },
      good[1]!,
      good[2]!,
    ]);
    expect(first?.headline).toBe("POWER BILLS CLIMB AGAIN");
  });
  it("An editor pasting a script laid out as scenes with a title, subtitle and script gets one beat for each scene", () => {
    const pasted = [
      "TITLE: State House Seeks Extra KSh8.4 Billion for 2027/28",
      "",
      "SCENE 1",
      "TITLE: State House Wants More Money",
      "SUBTITLE: Says its proposed budget is not enough",
      "SCRIPT: State House wants Parliament to add KSh8.427 billion to its proposed budget. It says the ceiling is not enough.",
      "",
      "SCENE 2",
      "TITLE: Where Would the Money Go?",
      "SUBTITLE: Most of the extra cash is for operations",
      "SCRIPT: Most of the additional money is intended for day-to-day operations.",
      "",
      "SCENE 3",
      "TITLE: Parliament Must Decide",
      "SUBTITLE: The request is not yet approved",
      "SCRIPT: But this is only a funding request, not money that State House has already been given.",
    ].join("\n");
    const beats = applyScriptText([], pasted);
    expect(scriptHeadline(pasted)).toBe("State House Seeks Extra KSh8.4 Billion for 2027/28");
    expect(beats.map((b) => b.title)).toEqual([
      "State House Wants More Money",
      "Where Would the Money Go?",
      "Parliament Must Decide",
    ]);
    expect(beats.map((b) => b.headline)).toEqual([
      "Says its proposed budget is not enough",
      "Most of the extra cash is for operations",
      "The request is not yet approved",
    ]);
    expect(beats[0]?.explainer).toBe(
      "State House wants Parliament to add KSh8.427 billion to its proposed budget. It says the ceiling is not enough.",
    );
    expect(scriptReadiness(scriptHeadline(pasted) ?? "", beats)).toBeNull();
    expect(applyScriptText([], scriptText(beats))).toEqual(beats);
  });
  it("A beat with its own title shows that title in the headline box while it is read, and a beat without one shows the video headline", () => {
    const story = reelStory(HEADLINE, "African Economy", [
      { ...good[0]!, title: "EPRA raises the charge" },
      good[1]!,
      good[2]!,
    ]);
    expect(story.titles).toEqual(["EPRA RAISES THE CHARGE", "", ""]);
  });
  it("The headline stays the same for the whole video while the strap line changes as each beat is read", () => {
    const story = reelStory(HEADLINE, "African Economy", good);
    const plan = planReel(story.texts, 3);
    expect(story.headline).toBe("POWER BILLS CLIMB AGAIN");
    expect(story.kicker).toBe("AFRICAN ECONOMY");
    const shown = plan.words.map(
      (words) =>
        story.straps[beatAt(plan, ((words[0]?.startMs ?? 0) + (words.at(-1)?.endMs ?? 0)) / 2)],
    );
    expect(shown).toEqual(["The main development", "The pressure behind it", "Closer to home"]);
  });
  it("A strap line never changes before the narrator has finished the beat before it", () => {
    const plan = planReel(
      good.map((b) => b.explainer),
      3,
    );
    plan.words.forEach((words, i) => {
      if (i)
        expect(plan.beatStarts[i]).toBeGreaterThanOrEqual(plan.words[i - 1]?.at(-1)?.endMs ?? 0);
    });
  });
});
