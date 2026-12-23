import { Easing, interpolate } from "remotion";
import { z } from "zod";
import archive from "./african-gdp.json";

const rowSchema = z.object({
  year: z.number().int().min(1900).max(2200),
  country: z.string().trim().min(1).max(60),
  code: z.string().max(12).default(""),
  value: z.number().finite().nonnegative(),
});
export const marketUnitSchema = z.enum(["usd", "number", "percent"]);
export type MarketUnit = z.infer<typeof marketUnitSchema>;
export const marketDatasetSchema = z
  .object({
    unit: marketUnitSchema.default("usd"),
    title: z.string().trim().min(1).max(100),
    metric: z.string().trim().min(1).max(100),
    sourceName: z.string().trim().min(1).max(120),
    sourceUrl: z
      .string()
      .url()
      .refine((s) => s.startsWith("https://"), "Use an HTTPS source address."),
    sourceUpdated: z.string().max(40),
    capturedAt: z.string().max(40),
    note: z.string().max(1200),
    rows: z.array(rowSchema).min(2).max(12000),
  })
  .superRefine((data, ctx) => {
    const keys = new Set<string>();
    for (const row of data.rows) {
      const key = `${row.year}:${row.country}`;
      if (keys.has(key))
        ctx.addIssue({ code: "custom", message: `${row.country} appears twice in ${row.year}.` });
      keys.add(key);
    }
    if (new Set(data.rows.map((r) => r.year)).size < 2)
      ctx.addIssue({ code: "custom", message: "Include at least two years." });
  });
export type MarketDataset = z.infer<typeof marketDatasetSchema>;
export type MarketShape = "wide" | "vertical" | "square";
export const MARKET_SIZES: Record<MarketShape, { width: number; height: number }> = {
  wide: { width: 1280, height: 720 },
  vertical: { width: 720, height: 1280 },
  square: { width: 1080, height: 1080 },
};
export const AFRICAN_GDP: MarketDataset = { ...archive, unit: "usd" };
export const marketYears = (data: MarketDataset) =>
  [...new Set(data.rows.map((r) => r.year))].sort((a, b) => a - b);
const money = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 2 });
const plain = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 2 });
/** Money is shortened to M, B or T; counts are written in full; shares carry a per cent sign. Two decimal places at most. */
export const marketValue = (value: number, unit: MarketUnit = "usd") =>
  unit === "percent"
    ? `${plain.format(value)}%`
    : unit === "number"
      ? plain.format(value)
      : value >= 1e12
        ? `$${money.format(value / 1e12)}T`
        : value >= 1e9
          ? `$${money.format(value / 1e9)}B`
          : value >= 1e6
            ? `$${money.format(value / 1e6)}M`
            : `$${money.format(value)}`;

export function marketCsv(data: MarketDataset): string {
  return (
    "year,country,value\n" +
    data.rows.map((r) => `${r.year},"${r.country.replaceAll('"', '""')}",${r.value}`).join("\n")
  );
}

const HEADINGS_HELP =
  "Use three columns, year, name and value, or one column of names followed by one column per year. Write values in full, not in millions or billions.";
const isYear = (cell: string) => /^(19|2[01])\d\d$/.test(cell);
/** A figure as typed in a sheet: spaces and well-formed thousands separators are dropped. A lone comma is never guessed to be a decimal point. */
const figure = (cell: string) => {
  const clean = cell.replace(/[\s\u00A0]/g, "");
  if (!clean) return Number.NaN;
  return /^\d{1,3}(,\d{3})+(\.\d+)?$/.test(clean)
    ? Number(clean.replaceAll(",", ""))
    : Number(clean);
};
const label = (cell: string) => {
  const text = cell.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : "";
};

export type MarketFigures = {
  rows: MarketDataset["rows"];
  /** What the file calls the things ranked, for example Company. */ nameLabel: string;
  /** What the file calls the figure, when it says more than "value". */ valueLabel: string;
};
/**
 * Reads an editor's sheet. Two layouts are understood: one row per year and name (year, name, value, with
 * any heading for the name and the figure), or one row per name with a column for each year. Quoted cells
 * may hold commas. A blank figure is left out, never read as zero.
 */
export function readMarketFigures(csv: string): MarketFigures {
  const lines: string[][] = [];
  let line: string[] = [];
  let cell = "";
  let quoted = false;
  const sample = csv.slice(0, csv.indexOf("\n") === -1 ? csv.length : csv.indexOf("\n"));
  // Sheets saved in some regional settings separate cells with semicolons or tabs.
  const comma =
    !sample.includes(",") && sample.includes(";")
      ? ";"
      : !sample.includes(",") && sample.includes("\t")
        ? "\t"
        : ",";
  for (let i = 0; i < csv.length; i++) {
    const ch = csv[i];
    if (ch === '"') {
      if (quoted && csv[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = !quoted;
    } else if (ch === comma && !quoted) {
      line.push(cell.trim());
      cell = "";
    } else if (ch === "\n" && !quoted) {
      line.push(cell.trim());
      if (line.some(Boolean)) lines.push(line);
      line = [];
      cell = "";
    } else if (ch !== "\r") cell += ch;
  }
  if (quoted) throw new Error("A quoted cell is not closed.");
  line.push(cell.trim());
  if (line.some(Boolean)) lines.push(line);
  const header = lines.shift()?.map((c) => c.replace(/^\uFEFF/, "").trim());
  if (!header) throw new Error("This file is empty.");
  while (header.length > 1 && !header.at(-1)) header.pop();
  const first = (header[0] ?? "").toLowerCase();
  const row = (at: number, year: number, country: string, value: number) => {
    const parsed = rowSchema.safeParse({ year, country, value, code: "" });
    if (!parsed.success)
      throw new Error(
        `Row ${at}: invalid year, name or value. Write the value in full, as a number that is not below zero.`,
      );
    return parsed.data;
  };
  if (header.length === 3 && (first === "year" || first === "period")) {
    const rows = lines.map((cells, i) => {
      if (cells.length !== 3 || !cells[0] || !cells[1] || !cells[2])
        throw new Error(
          `Row ${i + 2}: include year, name and a numeric value; omit missing observations.`,
        );
      return row(i + 2, Number(cells[0]), cells[1], figure(cells[2]));
    });
    const value = (header[2] ?? "").toLowerCase();
    return {
      rows,
      nameLabel: label(header[1] ?? ""),
      valueLabel: ["value", "values", "amount", "figure"].includes(value)
        ? ""
        : label(header[2] ?? ""),
    };
  }
  const yearCols = header.slice(1);
  if (yearCols.length >= 2 && !isYear(first) && yearCols.every(isYear)) {
    const rows = lines.flatMap((cells, i) => {
      const name = cells[0];
      if (!name) throw new Error(`Row ${i + 2}: the first column must hold a name.`);
      return yearCols.flatMap((year, c) => {
        const raw = cells[c + 1];
        return raw ? [row(i + 2, Number(year), name, figure(raw))] : [];
      });
    });
    return { rows, nameLabel: label(header[0] ?? ""), valueLabel: "" };
  }
  throw new Error(HEADINGS_HELP);
}
/** The rows of an editor's sheet. See readMarketFigures. */
export const readMarketCsv = (csv: string): MarketDataset["rows"] => readMarketFigures(csv).rows;

export type MarketFrame = {
  year: number;
  nextYear: number;
  fraction: number;
  bars: { country: string; code: string; value: number; rank: number }[];
};
export function marketFrame(data: MarketDataset, years: number[], progress: number): MarketFrame {
  const p = Math.max(0, Math.min(1, progress)) * Math.max(0, years.length - 1);
  const i = Math.floor(p);
  const year = years[i] ?? 2000;
  const nextYear = years[Math.min(i + 1, years.length - 1)] ?? year;
  const fraction = p - i;
  const ranked = (y: number) =>
    data.rows
      .filter((r) => r.year === y)
      .sort((a, b) => b.value - a.value || a.country.localeCompare(b.country));
  const start = ranked(year);
  const end = ranked(nextYear);
  const endByName = new Map(end.map((r, index) => [r.country, { ...r, rank: index }]));
  const bars = start.flatMap((r, rank) => {
    const next = endByName.get(r.country);
    // No fabricated zeroes or interpolation through a missing observation.
    if (!next && fraction > 0) return [];
    return [
      {
        country: r.country,
        code: r.code,
        value: interpolate(fraction, [0, 1], [r.value, next?.value ?? r.value]),
        rank: interpolate(fraction, [0, 1], [rank, next?.rank ?? rank], {
          easing: Easing.inOut(Easing.cubic),
        }),
      },
    ];
  });
  return { year, nextYear, fraction, bars };
}
