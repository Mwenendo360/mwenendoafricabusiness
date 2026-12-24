import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Loader2, Plus, Radar, RefreshCw, Search, Trash2 } from "lucide-react";
import {
  getNewsroomOverview,
  upsertSocialAccount,
  deleteSocialAccount,
  syncNewsroomSourcesRegistry,
} from "@/lib/newsroom/commandcentre.functions";
import { tierLabel } from "@/lib/newsroom/config";
import { formatNairobiTime } from "@/lib/newsroom/time";

import { SocialServiceStatus } from "./TrendingSocialPicker";

type SocialRow = {
  id: string;
  platform: string;
  handle: string;
  display_name: string;
  account_type: string;
  tier: number;
  priority: number;
  verified: boolean;
  topics: string[];
  regions: string[];
  enabled: boolean;
  last_checked_at: string | null;
  last_error: string | null;
};

type SocialInput = {
  id?: string;
  platform: string;
  handle: string;
  display_name: string;
  account_type: string;
  tier: number;
  priority: number;
  verified: boolean;
  topics: string[];
  regions: string[];
  enabled: boolean;
};

const PLATFORMS = ["x", "facebook", "instagram", "linkedin", "youtube", "tiktok", "threads"];
const ACCOUNT_TYPES = [
  { value: "government", label: "Government" },
  { value: "agency", label: "State agency / institution" },
  { value: "spokesperson", label: "Official spokesperson" },
  { value: "official", label: "Verified official" },
  { value: "public_figure", label: "Celebrity / public figure" },
  { value: "influencer", label: "Influencer" },
  { value: "company", label: "Company / organisation" },
  { value: "other", label: "Other high-value account" },
];

/**
 * Monitored social accounts, shown directly under the Social pulse tool so the
 * accounts feeding the pulse can be curated in the same place they are used.
 */
export function SocialAccountsPanel() {
  const qc = useQueryClient();
  const overviewFn = useServerFn(getNewsroomOverview);
  const saveFn = useServerFn(upsertSocialAccount);
  const delFn = useServerFn(deleteSocialAccount);
  const syncRegistryFn = useServerFn(syncNewsroomSourcesRegistry);

  const q = useQuery({
    queryKey: ["newsroom-overview"],
    queryFn: async () => {
      const res = await overviewFn();
      if (!res || typeof res !== "object" || !("settings" in res)) {
        throw new Error("Could not load newsroom overview");
      }
      return res;
    },
  });
  const accounts = useMemo(
    () =>
      ((q.data as { socialAccounts?: SocialRow[] } | undefined)?.socialAccounts ??
        []) as SocialRow[],
    [q.data],
  );
  const [accountQuery, setAccountQuery] = useState("");
  const filteredAccounts = useMemo(() => {
    const query = accountQuery.trim().toLowerCase();
    if (!query) return accounts;
    return accounts.filter((a) => {
      const topics = Array.isArray(a.topics) ? a.topics.join(" ") : "";
      const regions = Array.isArray(a.regions) ? a.regions.join(" ") : "";
      return `${a.display_name ?? ""} ${a.handle ?? ""} ${a.platform ?? ""} ${a.account_type ?? ""} ${topics} ${regions}`
        .toLowerCase()
        .includes(query);
    });
  }, [accounts, accountQuery]);

  // Refresh both the account list and every downstream discovery surface
  // (Social pulse, headline fetcher, source monitor) so the Desk stays in sync.
  const syncAll = () => {
    qc.invalidateQueries({ queryKey: ["newsroom-overview"] });
    qc.invalidateQueries({ queryKey: ["newsroom-source-monitor"] });
    qc.invalidateQueries({ queryKey: ["trending-social-latest"] });
    qc.invalidateQueries({ queryKey: ["trending-headlines-latest"] });
  };

  const saveM = useMutation({
    mutationFn: (v: SocialInput) => saveFn({ data: v }),
    onSuccess: () => {
      syncAll();
      toast.success("Account saved · Social pulse updated");
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Failed"),
  });
  const delM = useMutation({
    mutationFn: (id: string) => delFn({ data: { id } }),
    onSuccess: () => {
      syncAll();
      toast.success("Account removed");
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Failed"),
  });
  const syncM = useMutation({
    mutationFn: () => syncRegistryFn({}),
    onSuccess: (r) => {
      syncAll();
      toast.success(
        `Roster synced: ${r.totalSocialAccounts} official, leader & public figure accounts`,
      );
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Roster sync failed"),
  });

  const empty = {
    platform: "x",
    handle: "",
    display_name: "",
    account_type: "government",
    tier: 1,
    priority: 4,
    verified: true,
    topics: "",
    regions: "KE",
  };
  const [form, setForm] = useState(empty);

  const rowInput = (a: SocialRow, patch: Partial<SocialInput>): SocialInput => ({
    id: a.id,
    platform: a.platform,
    handle: a.handle,
    display_name: a.display_name,
    account_type: a.account_type,
    tier: Number(a.tier) || 2,
    priority: Number(a.priority) || 3,
    verified: Boolean(a.verified),
    topics: Array.isArray(a.topics) ? a.topics : [],
    regions: Array.isArray(a.regions) ? a.regions : [],
    enabled: a.enabled !== false,
    ...patch,
  });

  return (
    <div className="space-y-3">
      <div className="rounded-2xl border border-border bg-card p-4 shadow-soft">
        <SocialServiceStatus />
      </div>
      <div className="rounded-2xl border border-border bg-card p-4 shadow-soft">
        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Radar className="h-4 w-4 text-primary" />
            <p className="text-sm font-semibold">Monitor a social account</p>
            <span className="text-xs text-muted-foreground">({accounts.length} active)</span>
          </div>
          <button
            type="button"
            onClick={() => syncM.mutate()}
            disabled={syncM.isPending}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-medium hover:bg-muted/60 disabled:opacity-50"
          >
            {syncM.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            Sync official &amp; leader roster
          </button>
        </div>
        <p className="mb-3 text-[11px] text-muted-foreground">
          Accounts added here feed the Social pulse above and the autonomous discovery cycles.
          Monitored posts become leads, never finished stories. Government and state-agency accounts
          are treated as primary sources; everything else is a tip that must be corroborated before
          publication.
        </p>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          <select
            value={form.platform}
            onChange={(e) => setForm({ ...form, platform: e.target.value })}
            className="select-base"
          >
            {PLATFORMS.map((p) => (
              <option key={p} value={p}>
                {p === "x" ? "X (Twitter)" : p}
              </option>
            ))}
          </select>
          <input
            placeholder="Handle (e.g. StateHouseKenya)"
            value={form.handle}
            onChange={(e) => setForm({ ...form, handle: e.target.value })}
            className="input-base"
          />
          <input
            placeholder="Display name"
            value={form.display_name}
            onChange={(e) => setForm({ ...form, display_name: e.target.value })}
            className="input-base"
          />
          <select
            value={form.account_type}
            onChange={(e) => setForm({ ...form, account_type: e.target.value })}
            className="select-base"
          >
            {ACCOUNT_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
          <select
            value={form.tier}
            onChange={(e) => setForm({ ...form, tier: Number(e.target.value) })}
            className="select-base"
          >
            {[1, 2, 3, 4].map((t) => (
              <option key={t} value={t}>
                {tierLabel(t)}
              </option>
            ))}
          </select>
          <select
            value={form.priority}
            onChange={(e) => setForm({ ...form, priority: Number(e.target.value) })}
            className="select-base"
          >
            {[5, 4, 3, 2, 1].map((p) => (
              <option key={p} value={p}>
                Priority {p}
              </option>
            ))}
          </select>
          <input
            placeholder="Topics (comma separated)"
            value={form.topics}
            onChange={(e) => setForm({ ...form, topics: e.target.value })}
            className="input-base"
          />
          <input
            placeholder="Regions (KE, AF, WORLD)"
            value={form.regions}
            onChange={(e) => setForm({ ...form, regions: e.target.value })}
            className="input-base"
          />
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <input
              type="checkbox"
              checked={form.verified}
              onChange={(e) => setForm({ ...form, verified: e.target.checked })}
            />
            Verified account
          </label>
        </div>
        <button
          onClick={() => {
            if (!form.handle.trim() || !form.display_name.trim())
              return toast.error("Handle and display name are required");
            saveM.mutate({
              platform: form.platform,
              handle: form.handle.trim().replace(/^@/, ""),
              display_name: form.display_name.trim(),
              account_type: form.account_type,
              tier: form.tier,
              priority: form.priority,
              verified: form.verified,
              topics: form.topics
                .split(",")
                .map((s) => s.trim().toLowerCase())
                .filter(Boolean),
              regions: form.regions
                .split(",")
                .map((s) => s.trim().toUpperCase())
                .filter(Boolean),
              enabled: true,
            });
            setForm(empty);
          }}
          disabled={saveM.isPending}
          className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-gradient-primary px-3 py-2 text-xs font-semibold text-primary-foreground shadow-soft disabled:opacity-50"
        >
          <Plus className="h-3.5 w-3.5" /> Add account
        </button>
      </div>

      <div className="max-h-[60vh] overflow-y-auto rounded-2xl border border-border bg-card shadow-soft">
        <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 border-b border-border bg-card/95 p-3 backdrop-blur-sm">
          <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            All monitored social accounts ({filteredAccounts.length} of {accounts.length})
          </span>
          <label className="relative flex items-center">
            <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-muted-foreground" />
            <input
              value={accountQuery}
              onChange={(e) => setAccountQuery(e.target.value)}
              placeholder="Search handles, leaders, agencies..."
              className="input-base h-8 w-56 pl-8 text-xs"
            />
          </label>
        </div>
        {filteredAccounts.map((a) => {
          const topics = Array.isArray(a.topics) ? a.topics : [];
          const isEnabled = a.enabled !== false;
          const tier = Number(a.tier) || 2;
          const priority = Number(a.priority) || 3;
          return (
            <div
              key={a.id}
              className="flex flex-wrap items-center justify-between gap-2 border-b border-border p-3 last:border-0"
            >
              <div className="min-w-0">
                <p className="text-sm font-medium">
                  {a.display_name}{" "}
                  <span className="text-xs text-muted-foreground">
                    · @{a.handle} · {a.platform === "x" ? "X" : a.platform}
                  </span>
                </p>
                <p className="text-[11px] text-muted-foreground">
                  {ACCOUNT_TYPES.find((t) => t.value === a.account_type)?.label ?? a.account_type} ·{" "}
                  {tierLabel(tier)} · priority {priority}
                  {a.verified ? " · verified" : " · unverified"}
                  {topics.length ? ` · ${topics.join(", ")}` : ""}
                  {a.last_checked_at
                    ? ` · checked ${formatNairobiTime(a.last_checked_at)}`
                    : " · not checked yet"}
                  {a.last_error ? ` · error: ${a.last_error}` : ""}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <select
                  value={priority}
                  onChange={(e) => saveM.mutate(rowInput(a, { priority: Number(e.target.value) }))}
                  className="select-base h-8 text-[11px]"
                >
                  {[5, 4, 3, 2, 1].map((p) => (
                    <option key={p} value={p}>
                      P{p}
                    </option>
                  ))}
                </select>
                <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={isEnabled}
                    onChange={() => saveM.mutate(rowInput(a, { enabled: !isEnabled }))}
                  />
                  Active
                </label>
                <button
                  onClick={() => delM.mutate(a.id)}
                  className="rounded-lg border border-destructive/40 p-1.5 text-destructive hover:bg-destructive/10"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          );
        })}
        {!filteredAccounts.length && (
          <p className="p-6 text-center text-xs text-muted-foreground">
            {accounts.length === 0
              ? "No monitored accounts yet — click Sync official & leader roster or add one above."
              : "No social accounts match your search."}
          </p>
        )}
      </div>
    </div>
  );
}
