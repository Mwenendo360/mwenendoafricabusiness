// Country name to flag for the animated market charts. Browser-safe: the flag
// pictures are plain files under /flags, named by two-letter country code.
const CODES =
  "ad ae af ag ai al am ao aq ar as at au aw ax az ba bb bd be bf bg bh bi bj bl bm bn bo bq br bs bt bv bw by bz ca cc cd cf cg ch ci ck cl cm cn co cr cu cv cw cx cy cz de dj dk dm do dz ec ee eg eh er es et fi fj fk fm fo fr ga gb gd ge gf gg gh gi gl gm gn gp gq gr gs gt gu gw gy hk hm hn hr ht hu id ie il im in io iq ir is it je jm jo jp ke kg kh ki km kn kp kr kw ky kz la lb lc li lk lr ls lt lu lv ly ma mc md me mf mg mh mk ml mm mn mo mp mq mr ms mt mu mv mw mx my mz na nc ne nf ng ni nl no np nr nu nz om pa pe pf pg ph pk pl pm pn pr ps pt pw py qa re ro rs ru rw sa sb sc sd se sg sh si sj sk sl sm sn so sr ss st sv sx sy sz tc td tf tg th tj tk tl tm tn to tr tt tv tw tz ua ug um us uy uz va vc ve vg vi vn vu wf ws xk ye yt za zm zw".split(
    " ",
  );

/** Names sources use that differ from the standard English country name. */
const ALIASES: Record<string, string> = {
  "dr congo": "cd",
  drc: "cd",
  "democratic republic of congo": "cd",
  "democratic republic of the congo": "cd",
  "congo, dem. rep.": "cd",
  "congo kinshasa": "cd",
  "republic of congo": "cg",
  "republic of the congo": "cg",
  congo: "cg",
  "congo, rep.": "cg",
  "congo, republic": "cg",
  "congo brazzaville": "cg",
  "cabo verde": "cv",
  "cape verde": "cv",
  "ivory coast": "ci",
  "cote d'ivoire": "ci",
  "gambia, the": "gm",
  "egypt, arab rep.": "eg",
  swaziland: "sz",
  "sao tome and principe": "st",
  usa: "us",
  "united states of america": "us",
  uk: "gb",
  britain: "gb",
  uae: "ae",
  russia: "ru",
  "russian federation": "ru",
  "south korea": "kr",
  "korea, rep.": "kr",
  "north korea": "kp",
  turkiye: "tr",
  turkey: "tr",
  "iran, islamic rep.": "ir",
  vietnam: "vn",
  "czech republic": "cz",
};

const tidy = (name: string) =>
  name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[’‘`]/g, "'")
    .replace(/&/g, "and")
    .replace(/-/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
    .replace(/^the /, "");

let names: Map<string, string> | null = null;
function known(): Map<string, string> {
  if (names) return names;
  const map = new Map<string, string>();
  try {
    const display = new Intl.DisplayNames(["en-GB"], { type: "region" });
    for (const code of CODES) {
      const name = display.of(code.toUpperCase());
      if (name) map.set(tidy(name), code);
    }
  } catch {
    /* Aliases still apply where the browser has no country names. */
  }
  for (const [name, code] of Object.entries(ALIASES)) map.set(tidy(name), code);
  names = map;
  return map;
}

/** Two-letter flag code for a country name, or null when the name is not a country we can place. */
export function flagCode(country: string): string | null {
  const name = tidy(country);
  if (!name) return null;
  if (name.length === 2 && CODES.includes(name)) return name;
  return known().get(name) ?? null;
}

export const flagUrl = (code: string) => `/flags/${code}.svg`;
