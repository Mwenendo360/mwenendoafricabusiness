import type { StandardsReport } from "@/lib/newsroom/editorial-standards";

/**
 * Publication checklist. Every rule is plain application logic, so the
 * standards hold whether or not AI assistance is available, and the desk sees
 * them before publishing rather than after.
 */
export function StandardsChecklist({ report, title }: { report: StandardsReport; title?: string }) {
  return (
    <div className="rounded-lg border p-4">
      <p className="text-sm font-semibold">
        {title ?? "Publication checklist"}{" "}
        <span className={report.ok ? "text-[#00843D]" : "text-[#C8102E]"}>
          {report.ok ? "· ready to publish" : "· not ready yet"}
        </span>
      </p>
      <ul className="mt-3 space-y-1.5">
        {report.checks.map((c) => (
          <li key={c.id} className="flex items-start gap-2 text-xs">
            <span
              className={
                c.ok
                  ? "text-[#00843D]"
                  : c.level === "blocking"
                    ? "text-[#C8102E]"
                    : "text-muted-foreground"
              }
            >
              {c.ok ? "✓" : c.level === "blocking" ? "✕" : "!"}
            </span>
            <span>
              <span className="font-medium">{c.label}.</span>{" "}
              <span className="text-muted-foreground">{c.detail}</span>
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-xs text-muted-foreground">These checks never use AI credits.</p>
    </div>
  );
}
