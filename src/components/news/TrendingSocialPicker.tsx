import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  Copy,
  Facebook,
  Flame,
  Globe,
  Loader2,
  Plus,
  ShieldCheck,
  Sparkles,
  Twitter,
  Inbox,
  Wifi,
  WifiOff,
  Timer,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import {
  fetchTrendingSocialPosts,
  getSocialSearchStatus,
  testSocialConnection,
} from "@/lib/news-writing.functions";
import { sendToIntake } from "@/lib/newsroom/intake-handoff";
import type { Freshness } from "./TrendingHeadlinesPicker";

/**
 * Service health panel: Connected / Rate limited / Disconnected / Error, the
 * real provider reason, and a manual "Test Social Connection" probe. Polling
 * backs off automatically and stops entirely when the provider is disconnected,
 * because retrying cannot fix a credential problem.
 */
export function SocialServiceStatus() {
  const statusFn = useServerFn(getSocialSearchStatus);
  const testFn = useServerFn(testSocialConnection);
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["social-search-status"],
    queryFn: () => statusFn(),
    refetchInterval: (query) => {
      const d = query.state.data as
        { state?: string; cooldown_seconds_remaining?: number } | undefined;
      if (!d) return 60_000;
      if (d.state === "disconnected" || d.state === "unconfigured") return false;
      if (d.state === "rate_limited")
        return Math.max(15_000, (d.cooldown_seconds_remaining ?? 30) * 1000);
      return 60_000;
    },
  });
  const test = useMutation({
    mutationFn: () => testFn(),
    onSuccess: (r) => {
      qc.setQueryData(["social-search-status"], r.status);
      if (r.ok) toast.success(r.message);
      else toast.error(r.message);
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Connection test failed"),
  });
  const s = q.data;
  if (!s) return null;

  const tone =
    s.state === "connected"
      ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
      : s.state === "unconfigured"
        ? "bg-sky-500/10 text-sky-700 dark:text-sky-300"
        : s.state === "rate_limited"
          ? "bg-amber-500/10 text-amber-600 dark:text-amber-400"
          : s.state === "disconnected" || s.state === "error"
            ? "bg-destructive/10 text-destructive"
            : "bg-muted text-muted-foreground";
  const Icon =
    s.state === "connected" || s.state === "unconfigured"
      ? Wifi
      : s.state === "rate_limited"
        ? Timer
        : WifiOff;
  const label =
    s.state === "connected"
      ? "Social search: connected"
      : s.state === "rate_limited"
        ? `Social search: rate limited, resumes in ${Math.max(1, s.cooldown_seconds_remaining)}s`
        : s.state === "unconfigured"
          ? "Social search: indexed backup active"
          : s.state === "disconnected"
            ? "Social search: disconnected"
            : "Social search: error";

  return (
    <div className="flex flex-wrap items-center gap-2">
      <span
        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${tone}`}
      >
        <Icon className="h-3 w-3" />
        {label}
      </span>
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="h-7 px-2 text-[11px]"
        onClick={() => test.mutate()}
        disabled={test.isPending}
      >
        {test.isPending ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : null}
        Test Social Connection
      </Button>
      <p className="w-full text-[11px] text-muted-foreground">
        {s.reason}
        {s.action_required
          ? s.state === "unconfigured"
            ? ` ${s.action_required}`
            : ` Fix: ${s.action_required}`
          : ""}{" "}
        Other newsroom monitoring (Signals, Desk, writing, verification, publishing) is unaffected.
      </p>
    </div>
  );
}

const FRESHNESS_OPTIONS: { value: Freshness; label: string }[] = [
  { value: "h1", label: "Last 1 hour" },
  { value: "h3", label: "Last 3 hours" },
  { value: "h6", label: "Last 6 hours" },
  { value: "h12", label: "Last 12 hours" },
  { value: "h24", label: "Last 24 hours" },
  { value: "h48", label: "Last 48 hours" },
  { value: "week", label: "Last 7 days" },
  { value: "month", label: "Last 30 days" },
  { value: "custom", label: "Custom range…" },
];

const regionPresets = [
  "Global",
  "United States",
  "United Kingdom",
  "European Union",
  "Africa",
  "Kenya",
  "Nigeria",
  "South Africa",
  "India",
  "Middle East",
  "Asia-Pacific",
  "Latin America",
  "Australia",
  "Canada",
];

type Platform = "both" | "x" | "facebook";

export type TrendingSocialPost = {
  platform: "x" | "facebook";
  url: string;
  author: string;
  handle: string;
  snippet: string;
  publishedAt: string | null;
  domain: string;
  hasVideo: boolean;
  hasImage: boolean;
  monitored?: boolean;
  verified?: boolean;
  accountType?: string;
};

const ACCOUNT_TYPE_LABELS: Record<string, string> = {
  government: "Government",
  agency: "Agency",
  spokesperson: "Spokesperson",
  official: "Official",
  public_figure: "Public figure",
  company: "Company",
  influencer: "Influencer",
};

function formatDate(iso: string | null) {
  if (!iso) return "Recent";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "Recent";
  return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function formatDateTime(iso: string | null) {
  if (!iso) return "Time not stated";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "Time not stated";
  return d.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function postToNotes(p: TrendingSocialPost) {
  const platform = p.platform === "x" ? "X (Twitter)" : "Facebook";
  const who = `${p.author}${p.handle ? ` (${p.platform === "x" ? `@${p.handle}` : p.handle})` : ""}`;
  return [
    `${platform} post by ${who}`,
    `Posted: ${formatDateTime(p.publishedAt)}`,
    `Link: ${p.url}`,
    "",
    p.snippet || "(No post text captured. Open the link and transcribe the post before writing.)",
  ].join("\n");
}

function exportPosts(list: TrendingSocialPost[]) {
  if (!list.length) return;
  const first = list[0];
  sendToIntake({
    origin: "trending_social",
    replace: true,
    title: (first.snippet || first.author).slice(0, 140),
    notes: list.map(postToNotes).join("\n\n---\n\n"),
    urls: list.map((p) => p.url),
    sources: list
      .filter((p) => Boolean(p.url))
      .map((p) => ({
        url: p.url,
        name: p.author,
        domain: p.domain,
        headline: (p.snippet || p.author).slice(0, 140),
        official: Boolean(p.verified || p.monitored),
        published_at: p.publishedAt,
      })),
    verification_status: first.verified
      ? "verified_social"
      : first.monitored
        ? "monitored_social"
        : "unverified_social",
    meta: {
      source_name: list.length === 1 ? first.author : `${list.length} social posts`,
      platform:
        list.length === 1
          ? `${first.platform === "x" ? "X (Twitter)" : "Facebook"}${first.handle ? ` · ${first.handle}` : ""}`
          : "X / Facebook",
      captured_at: formatDateTime(first.publishedAt),
    },
  });
  toast.success(
    list.length === 1
      ? "Post loaded into Write from sources"
      : `${list.length} posts loaded into Write from sources`,
  );
}

function copy(text: string, label: string) {
  navigator.clipboard.writeText(text).then(
    () => toast.success(`${label} copied`),
    () => toast.error("Copy failed"),
  );
}

type Props = {
  compact?: boolean;
  defaultRegion?: string;
  defaultTopic?: string;
  onUse?: (post: TrendingSocialPost) => void;
  useLabel?: string;
};

const SOCIAL_CACHE_KEY = ["trending-social-latest"] as const;

export function TrendingSocialPicker({
  compact = false,
  defaultRegion = "Global",
  defaultTopic = "",
  onUse,
  useLabel = "Use as story",
}: Props) {
  const qc = useQueryClient();
  const [platform, setPlatform] = useState<Platform>("both");
  const [region, setRegion] = useState(defaultRegion);
  const [topic, setTopic] = useState(defaultTopic);
  const [freshness, setFreshness] = useState<Freshness>("h24");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [viralOnly, setViralOnly] = useState(true);
  const [verifiedOnly, setVerifiedOnly] = useState(true);
  const [posts, setPosts] = useState<TrendingSocialPost[]>(
    () => (qc.getQueryData(SOCIAL_CACHE_KEY) as TrendingSocialPost[] | undefined) ?? [],
  );

  const fetchFn = useServerFn(fetchTrendingSocialPosts);
  const mut = useMutation({
    mutationFn: () => {
      if (freshness === "custom" && (!customFrom || !customTo)) {
        throw new Error("Pick a custom From and To date.");
      }
      return fetchFn({
        data: {
          platform,
          region,
          topic: topic.trim() || undefined,
          freshness,
          viralOnly,
          verifiedOnly,
          ...(freshness === "custom" ? { customFrom, customTo } : {}),
          count: 12,
        },
      });
    },
    onSuccess: (res) => {
      setPosts(res.posts);
      qc.setQueryData(SOCIAL_CACHE_KEY, res.posts);
      if (res.notice) toast.info(res.notice);
    },

    onError: (e: unknown) =>
      toast.error(e instanceof Error ? e.message : "Failed to fetch trending social posts"),
  });

  return (
    <Card className={compact ? "shadow-soft" : undefined}>
      <CardHeader className={compact ? "p-4 pb-3" : undefined}>
        <div className="flex items-start gap-3">
          <div className="rounded-lg bg-primary/10 p-2 text-primary">
            <Flame className={compact ? "h-4 w-4" : "h-6 w-6"} />
          </div>
          <div className="space-y-1 min-w-0">
            <CardTitle className={compact ? "text-base" : "text-2xl"}>
              Trending & viral social posts
            </CardTitle>
            <p className={compact ? "text-xs text-muted-foreground" : "text-muted-foreground"}>
              Surface high-traction posts from X and Facebook you can spin into a newsroom story.
            </p>
            <SocialServiceStatus />
          </div>
          <Badge variant="secondary" className="gap-1 shrink-0">
            <Sparkles className="h-3 w-3" /> AI
          </Badge>
        </div>
      </CardHeader>
      <CardContent className={compact ? "p-4 pt-0 space-y-3" : "space-y-4"}>
        <div
          className={`grid gap-3 ${compact ? "sm:grid-cols-2" : "sm:grid-cols-2 lg:grid-cols-4"}`}
        >
          <div className="space-y-1.5">
            <Label className="text-xs">Platform</Label>
            <Select value={platform} onValueChange={(v) => setPlatform(v as Platform)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="both">X + Facebook</SelectItem>
                <SelectItem value="x">X (Twitter) only</SelectItem>
                <SelectItem value="facebook">Facebook only</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Region</Label>
            <Select value={region} onValueChange={setRegion}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {regionPresets.map((r) => (
                  <SelectItem key={r} value={r}>
                    {r}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Topic / keyword</Label>
            <Input
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="e.g. elections, iPhone, Manchester United"
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Freshness</Label>
            <Select value={freshness} onValueChange={(v) => setFreshness(v as Freshness)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {FRESHNESS_OPTIONS.map((f) => (
                  <SelectItem key={f.value} value={f.value}>
                    {f.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {freshness === "custom" && (
              <div className="grid grid-cols-2 gap-2 mt-1.5">
                <Input
                  type="date"
                  value={customFrom}
                  onChange={(e) => setCustomFrom(e.target.value)}
                  aria-label="From"
                />
                <Input
                  type="date"
                  value={customTo}
                  onChange={(e) => setCustomTo(e.target.value)}
                  aria-label="To"
                />
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Button
            size={compact ? "sm" : "default"}
            onClick={() => mut.mutate()}
            disabled={mut.isPending}
          >
            {mut.isPending ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Fetching…
              </>
            ) : (
              <>
                <Globe className="mr-2 h-4 w-4" />
                Fetch trending posts
              </>
            )}
          </Button>
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <Switch checked={verifiedOnly} onCheckedChange={setVerifiedOnly} />
            Verified accounts only
          </label>
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <Switch checked={viralOnly} onCheckedChange={setViralOnly} />
            Viral / breaking bias
          </label>
          {posts.length > 0 && (
            <Button
              type="button"
              size={compact ? "sm" : "default"}
              variant="outline"
              onClick={() => exportPosts(posts)}
            >
              <Inbox className="mr-2 h-4 w-4" /> Send all to New article
            </Button>
          )}
          {posts.length > 0 && (
            <span className="text-xs text-muted-foreground">
              {posts.length} posts · {region} ·{" "}
              {platform === "both" ? "X + Facebook" : platform === "x" ? "X" : "Facebook"}
              {verifiedOnly ? " · verified only" : ""}
              {topic.trim() ? ` · ${topic.trim()}` : ""}
            </span>
          )}
        </div>

        <p className="text-[11px] text-muted-foreground">
          {verifiedOnly
            ? "Showing only posts authored by verified real pages and people from your monitored roster. Author names appear on every post."
            : "Showing public posts surfaced by web search. Verify account authenticity, engagement counts, and context before publishing."}
        </p>

        {posts.length === 0 && !mut.isPending && (
          <p className="text-sm text-muted-foreground">
            No posts yet. Pick a platform, region, topic and freshness, then fetch.
          </p>
        )}

        {posts.length > 0 && (
          <ol className="space-y-2 max-h-[28rem] overflow-auto pr-1">
            {posts.map((p, i) => (
              <li
                key={p.url}
                className="rounded-lg border border-border p-3 transition hover:bg-muted/40"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-medium text-muted-foreground">{i + 1}.</span>
                      <a
                        href={p.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-sm font-bold leading-tight text-foreground hover:underline break-words"
                      >
                        {p.author}
                      </a>
                      {p.verified ? (
                        <Badge
                          variant="outline"
                          className="gap-1 border-emerald-500/40 bg-emerald-500/10 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300"
                        >
                          <ShieldCheck className="h-3 w-3" /> Verified
                        </Badge>
                      ) : !p.monitored ? (
                        <Badge
                          variant="outline"
                          className="border-amber-500/40 bg-amber-500/10 text-[10px] text-amber-800 dark:text-amber-300"
                        >
                          Unverified
                        </Badge>
                      ) : null}
                      {p.handle && (
                        <span className="text-xs text-muted-foreground">
                          {p.platform === "x" ? `@${p.handle}` : p.handle}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <Badge variant="secondary" className="gap-1 text-[10px]">
                        {p.platform === "x" ? (
                          <>
                            <Twitter className="h-3 w-3" /> X
                          </>
                        ) : (
                          <>
                            <Facebook className="h-3 w-3" /> Facebook
                          </>
                        )}
                      </Badge>
                      {p.accountType && ACCOUNT_TYPE_LABELS[p.accountType] && (
                        <Badge variant="outline" className="text-[10px]">
                          {ACCOUNT_TYPE_LABELS[p.accountType]}
                        </Badge>
                      )}
                      {p.monitored && !p.verified && (
                        <Badge variant="outline" className="text-[10px]">
                          Monitored account
                        </Badge>
                      )}
                      <span>{formatDate(p.publishedAt)}</span>
                      <span className="truncate">· {p.domain}</span>
                      {p.hasVideo && (
                        <Badge variant="outline" className="text-[10px]">
                          Video
                        </Badge>
                      )}
                      {p.hasImage && !p.hasVideo && (
                        <Badge variant="outline" className="text-[10px]">
                          Image
                        </Badge>
                      )}
                    </div>

                    {p.snippet && (
                      <p className="text-xs text-muted-foreground line-clamp-3">{p.snippet}</p>
                    )}
                  </div>
                  <div className="flex shrink-0 flex-col gap-1">
                    <Button type="button" size="sm" variant="outline" asChild>
                      <a href={p.url} target="_blank" rel="noopener noreferrer">
                        <Globe className="mr-1 h-3.5 w-3.5" /> View post
                      </a>
                    </Button>
                    {onUse && (
                      <Button type="button" size="sm" variant="secondary" onClick={() => onUse(p)}>
                        <Plus className="mr-1 h-3.5 w-3.5" /> {useLabel}
                      </Button>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => exportPosts([p])}
                    >
                      <Inbox className="mr-1 h-3.5 w-3.5" /> Send to New article
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        copy(
                          `${p.author}${p.handle ? ` (@${p.handle})` : ""}: ${p.url}\n\n${p.snippet}`,
                          "Post",
                        )
                      }
                    >
                      <Copy className="mr-1 h-3.5 w-3.5" /> Copy
                    </Button>
                  </div>
                </div>
              </li>
            ))}
          </ol>
        )}
      </CardContent>
    </Card>
  );
}
