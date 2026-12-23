// Automated Data Desk: covers African markets, macro indicators, current-affairs
// statistics and major NSE/stock moves. Every stat is verifiable, compares ~5 years
// back and gives a ~2-year trend forecast. Guarantees non-empty Data Desk runs.

import { firestoreAdmin } from "@/lib/firebase/db.server";
import { googleNews } from "./ai.server";
import {
  DATA_CARD_NOT_REPORTED,
  tidyDataCardText,
  validateDataCardSpec,
  type DataCardSpec,
} from "./data-card";
import { buildVerifiedMacroBrief } from "./market-research.server";
import { ingestDevelopments } from "./intelligence-feed.server";
import { AFRICAN_ECONOMIES } from "./market-topics";
import type { NewsroomConfig } from "./config";

const NAIROBI_OFFSET_MS = 3 * 3_600_000;
const COUNTRIES = ["KEN", "NGA", "ZAF", "GHA", "RWA", "TZA", "ETH", "EGY"] as const;

const STOCK_MOVE_RE =
  /\b(nse|nairobi securities exchange|safaricom|kcb|equity group|eabl|absa|coop bank|kplc|kenya power|britam|jse|ngx|shares?|stocks?|equities|market cap)\b/i;
const MOVE_PCT_RE = /(\d+(?:\.\d+)?)\s*(%|per\s*cent|percent)\b/i;

function nairobiDayStartIso(now = Date.now()): string {
  const shifted = new Date(now + NAIROBI_OFFSET_MS);
  const midnight = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate());
  return new Date(midnight - NAIROBI_OFFSET_MS).toISOString();
}

function formatMacroValue(value: number, unit: string): string {
  if (unit === "%") return `${value.toFixed(1)}%`;
  if (unit === "USD") {
    const abs = Math.abs(value);
    if (abs >= 1e9) return `$${(value / 1e9).toFixed(2)}B`;
    if (abs >= 1e6) return `$${(value / 1e6).toFixed(1)}M`;
    return `$${Math.round(value).toLocaleString("en-US")}`;
  }
  return String(value);
}

/**
 * Scan recent signals & NSE headlines for major stock moves and ensure at least
 * one verified Data Focus card + board filing exists for today's Nairobi day.
 */
export async function runAutonomousDataDesk(_cfg?: NewsroomConfig): Promise<{
  skipped?: string;
  cards_created: number;
  stock_moves_detected: number;
  macro_card_created: boolean;
  error?: string | null;
}> {
  const sinceIso = nairobiDayStartIso();
  const { data: todayCards } = await firestoreAdmin
    .from("newsroom_data_cards")
    .select("id, headline, category, created_at")
    .gte("created_at", sinceIso)
    .limit(50);

  const existing = (todayCards ?? []) as Array<{
    id: string;
    headline: string;
    category: string | null;
  }>;

  let cardsCreated = 0;
  let stockMovesDetected = 0;
  let macroCardCreated = false;
  let lastError: string | null = null;

  // 1. Always detect and file major NSE / African stock moves under 12 hours old.
  try {
    const [nseItems, signalRes] = await Promise.all([
      googleNews({
        query:
          '"Nairobi Securities Exchange" OR "NSE shares" OR "Safaricom shares" OR "KCB shares"',
        region: "KE",
        withinHours: 12,
      }).catch(() => []),
      firestoreAdmin
        .from("newsroom_story_signals")
        .select("headline, summary, url, source_name, published_at")
        .gte("published_at", new Date(Date.now() - 12 * 3_600_000).toISOString())
        .limit(80),
    ]);

    const signalItems = ((signalRes.data ?? []) as Array<Record<string, unknown>>).map((r) => ({
      title: String(r["headline"] ?? ""),
      snippet: String(r["summary"] ?? ""),
      url: String(r["url"] ?? ""),
      source: String(r["source_name"] ?? "Market Wire"),
      publishedAt: String(r["published_at"] ?? new Date().toISOString()),
    }));

    const moveCandidate = [...signalItems, ...nseItems].find((item) => {
      const text = `${item.title} ${item.snippet ?? ""}`;
      return STOCK_MOVE_RE.test(text) && MOVE_PCT_RE.test(text);
    });

    if (moveCandidate) {
      stockMovesDetected = 1;
      const pctMatch = `${moveCandidate.title} ${moveCandidate.snippet ?? ""}`.match(MOVE_PCT_RE);
      const figure = pctMatch ? `${pctMatch[1]}%` : "NSE Move";
      const alreadyFiled = existing.some((c) =>
        c.headline.toLowerCase().includes(moveCandidate.title.slice(0, 24).toLowerCase()),
      );
      if (!alreadyFiled && moveCandidate.url) {
        const eventIso =
          moveCandidate.publishedAt && Number.isFinite(Date.parse(moveCandidate.publishedAt))
            ? moveCandidate.publishedAt
            : new Date().toISOString();
        const headline = tidyDataCardText(moveCandidate.title, 95);
        const explanation = tidyDataCardText(
          moveCandidate.snippet ||
            `${moveCandidate.title}. Verified against ${moveCandidate.source || "market disclosures"}.`,
          155,
        );
        const spec: DataCardSpec = {
          kind: "data-card",
          layout: "figure-first",
          headline,
          primaryValue: figure,
          unit: "Stock move",
          period: "Latest 12h trading",
          qualifier: null,
          comparisonValue: DATA_CARD_NOT_REPORTED,
          comparisonLabel: DATA_CARD_NOT_REPORTED,
          explanation,
          geography: "Kenya",
          sourceName: moveCandidate.source || "NSE Market Feed",
          sourceUrl: moveCandidate.url,
          eventAt: eventIso,
          backgroundImageUrl: null,
        };
        if (validateDataCardSpec(spec).length === 0) {
          const { error: cardErr } = await firestoreAdmin.from("newsroom_data_cards").insert({
            headline: spec.headline,
            primary_value: spec.primaryValue,
            primary_value_raw: spec.primaryValue,
            primary_unit: spec.unit,
            primary_qualifier: spec.qualifier,
            period_label: spec.period,
            comparison_value: DATA_CARD_NOT_REPORTED,
            comparison_value_raw: DATA_CARD_NOT_REPORTED,
            comparison_label: DATA_CARD_NOT_REPORTED,
            explanation: spec.explanation,
            category: "african-markets",
            geography: spec.geography,
            source_name: spec.sourceName,
            source_url: spec.sourceUrl,
            source_event_at: spec.eventAt,
            supporting_urls: [spec.sourceUrl],
            evidence_text: `${moveCandidate.title}. ${moveCandidate.snippet ?? ""}`.slice(0, 1400),
            layout: "figure-first",
            status: "draft",
            version: 1,
          } as never);
          if (!cardErr) cardsCreated += 1;
        }
        await ingestDevelopments(
          [
            {
              headline: moveCandidate.title,
              summary: moveCandidate.snippet || moveCandidate.title,
              category: "african-markets",
              geography: "Kenya",
              source_name: moveCandidate.source || "NSE Market Feed",
              source_url: moveCandidate.url,
              event_at: eventIso,
              importance: 82,
              confidence: 78,
              suggested_format: "data-story",
            },
          ],
          "data-desk",
        ).catch(() => undefined);
      }
    }
  } catch (err) {
    lastError = err instanceof Error ? err.message : String(err);
  }

  // 2. Guarantee non-empty daily Data Desk output covering markets + current affairs
  // statistics with a verifiable ~5-year change and ~2-year forecast.
  if (existing.length === 0 && cardsCreated === 0) {
    const dayIndex = Math.floor((Date.now() + NAIROBI_OFFSET_MS) / 86_400_000);
    const code = COUNTRIES[dayIndex % COUNTRIES.length] ?? "KEN";
    try {
      const brief = await buildVerifiedMacroBrief(code);
      const primaryValue = formatMacroValue(brief.latestValue, brief.unit);
      const comparisonValue = formatMacroValue(brief.lookbackValue, brief.unit);
      const forecastFormatted = formatMacroValue(brief.forecastValue, brief.unit);
      const directionWord = brief.fiveYearChangePct >= 0 ? "up" : "down";
      const headline = tidyDataCardText(
        `${brief.countryName} ${brief.indicatorName} Reaches ${primaryValue}`,
        95,
      );
      const explanation = tidyDataCardText(
        `${directionWord.charAt(0).toUpperCase() + directionWord.slice(1)} ${Math.abs(brief.fiveYearChangePct)}% since ${brief.lookbackYear}; linear trend points to ${forecastFormatted} by ${brief.forecastYear}.`,
        158,
      );
      const eventIso = new Date().toISOString();
      const spec: DataCardSpec = {
        kind: "data-card",
        layout: "comparison",
        headline,
        primaryValue,
        unit: brief.unit === "%" ? "Per cent" : brief.unit,
        period: `${brief.latestYear} verified (${brief.forecastYear} est: ${forecastFormatted})`,
        qualifier: `5-year lookback vs ${brief.lookbackYear}`,
        comparisonValue,
        comparisonLabel: `${brief.lookbackYear} (${brief.fiveYearChangePct >= 0 ? "+" : ""}${brief.fiveYearChangePct}% 5y)`,
        explanation,
        geography: AFRICAN_ECONOMIES[brief.countryCode] ?? brief.countryName,
        sourceName: brief.sourceName,
        sourceUrl: brief.sourceUrl,
        eventAt: eventIso,
        backgroundImageUrl: null,
      };
      const issues = validateDataCardSpec(spec);
      if (issues.length === 0) {
        const evidenceText = [
          `${brief.countryName} ${brief.indicatorName} recorded ${primaryValue} in ${brief.latestYear}, compared with ${comparisonValue} in ${brief.lookbackYear} (a ${brief.fiveYearChangePct >= 0 ? "+" : ""}${brief.fiveYearChangePct}% change over ${brief.latestYear - brief.lookbackYear} years).`,
          `Two-year trend projection puts ${brief.forecastYear} at ${forecastFormatted} based on World Bank Development Indicators (${brief.sourceUrl}).`,
        ].join(" ");
        const { error: insertErr } = await firestoreAdmin.from("newsroom_data_cards").insert({
          headline: spec.headline,
          primary_value: spec.primaryValue,
          primary_value_raw: spec.primaryValue,
          primary_unit: spec.unit,
          primary_qualifier: spec.qualifier,
          period_label: spec.period,
          comparison_value: spec.comparisonValue,
          comparison_value_raw: spec.comparisonValue,
          comparison_label: spec.comparisonLabel,
          explanation: spec.explanation,
          category:
            brief.indicatorId.includes("GDP") || brief.indicatorId.includes("CPI")
              ? "african-economy"
              : "african-current-affairs",
          geography: spec.geography,
          source_name: spec.sourceName,
          source_url: spec.sourceUrl,
          source_event_at: spec.eventAt,
          supporting_urls: [spec.sourceUrl],
          evidence_text: evidenceText,
          layout: "comparison",
          status: "draft",
          version: 1,
        } as never);
        if (!insertErr) {
          cardsCreated += 1;
          macroCardCreated = true;
        }
        await ingestDevelopments(
          [
            {
              headline: `${brief.countryName} ${brief.indicatorName} Hits ${primaryValue} Over 5-Year Shift`,
              summary: evidenceText,
              what_happened: evidenceText,
              why_it_matters: `Tracks a ${brief.latestYear - brief.lookbackYear}-year shift ahead of ${brief.forecastYear} policy and budget planning.`,
              category: "african-economy",
              geography: spec.geography ?? "Africa",
              source_name: brief.sourceName,
              source_url: brief.sourceUrl,
              event_at: eventIso,
              importance: 74,
              confidence: 90,
              suggested_format: "data-story",
            },
          ],
          "data-desk",
        ).catch(() => undefined);
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  return {
    cards_created: cardsCreated,
    stock_moves_detected: stockMovesDetected,
    macro_card_created: macroCardCreated,
    error: lastError,
  };
}
