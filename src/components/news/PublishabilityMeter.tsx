import {
  PUBLISHABILITY_FLOOR,
  PUBLISHABILITY_PASS,
  type PublishabilityReport,
} from "@/lib/newsroom/publishability";

const BAND_LABEL: Record<PublishabilityReport["band"], string> = {
  publish: "Ready to publish",
  review: "Needs an editor",
  reject: "Not worth publishing yet",
};

function bandColour(band: PublishabilityReport["band"]): string {
  return band === "publish" ? "#00843D" : band === "review" ? "#C8102E" : "#0B0B0C";
}

/**
 * Live Publishability meter. Pure presentation over a deterministic score,
 * so it updates as the editor types and never spends AI credits.
 */
export function PublishabilityMeter({
  report,
  passMark = PUBLISHABILITY_PASS,
}: {
  report: PublishabilityReport;
  passMark?: number;
}) {
  const colour = bandColour(report.band);
  return (
    <div className="rounded-lg border p-4">
      <div className="flex flex-wrap items-baseline gap-3">
        <p className="text-sm font-semibold">Publishability score</p>
        <span className="text-2xl font-bold tabular-nums" style={{ color: colour }}>
          {report.score}
          <span className="text-sm font-normal text-muted-foreground">/100</span>
        </span>
        <span className="text-xs font-medium" style={{ color: colour }}>
          {BAND_LABEL[report.band]}
        </span>
        <span className="ml-auto text-xs text-muted-foreground">Pass mark {passMark}</span>
      </div>

      <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-muted">
        <div
          className="h-full rounded-full transition-all"
          style={{ width: `${report.score}%`, background: colour }}
        />
      </div>
      <p className="mt-2 text-xs text-muted-foreground">{report.verdict}</p>

      <ul className="mt-3 space-y-2">
        {report.dimensions.map((d) => {
          const pct = Math.round((d.score / d.max) * 100);
          return (
            <li key={d.id} className="text-xs">
              <div className="flex items-center gap-2">
                <span className="font-medium">{d.label}</span>
                <span className="ml-auto tabular-nums text-muted-foreground">
                  {d.score}/{d.max}
                </span>
              </div>
              <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${pct}%`,
                    background: pct >= 70 ? "#00843D" : pct >= 40 ? "#C8102E" : "#9CA3AF",
                  }}
                />
              </div>
              <p className="mt-1 text-muted-foreground">{d.note}</p>
            </li>
          );
        })}
      </ul>

      {report.improvements.length > 0 && (
        <div className="mt-3 rounded-md bg-muted/50 p-3">
          <p className="text-xs font-semibold">Lift the score</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs text-muted-foreground">
            {report.improvements.slice(0, 4).map((tip) => (
              <li key={tip}>{tip}</li>
            ))}
          </ul>
        </div>
      )}

      <p className="mt-3 text-xs text-muted-foreground">
        Below {PUBLISHABILITY_FLOOR} the newsroom drops the story. Between {PUBLISHABILITY_FLOOR}{" "}
        and {passMark - 1} it comes here for an editor. This score never uses AI credits.
      </p>
    </div>
  );
}
