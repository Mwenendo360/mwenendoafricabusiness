import { useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Search } from "lucide-react";
import { toast } from "sonner";
import { listUsers, setUserRole } from "@/lib/admin.functions";
import {
  NEWSROOM_ROLES,
  ROLE_LABEL,
  ROLE_SUMMARY,
  highestRole,
  type NewsroomRole,
} from "@/lib/newsroom/roles";

type Filter = NewsroomRole | "all" | "none";

const BADGE: Record<NewsroomRole, string> = {
  admin: "border-primary/30 bg-primary/10 text-primary",
  editor_in_chief: "border-foreground bg-foreground text-background",
  editor: "border-border bg-secondary text-secondary-foreground",
  writer: "border-border bg-muted text-foreground",
};

const ORDER: NewsroomRole[] = [...NEWSROOM_ROLES].reverse();
const day = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })
    : "Never";

/** Everyone with an account and the newsroom role each holds; the administrator changes a role here. */
export function TeamRolesPanel() {
  const qc = useQueryClient();
  const listFn = useServerFn(listUsers);
  const roleFn = useServerFn(setUserRole);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("all");

  const q = useQuery({
    queryKey: ["admin-users", "team"],
    queryFn: () => listFn({ data: { page: 1, perPage: 100 } }),
  });

  const people = useMemo(
    () =>
      (q.data?.users ?? [])
        .map((u) => ({ ...u, role: highestRole(u.roles) }))
        .sort(
          (a, b) =>
            (a.role ? ORDER.indexOf(a.role) : ORDER.length) -
              (b.role ? ORDER.indexOf(b.role) : ORDER.length) ||
            (a.email ?? "").localeCompare(b.email ?? ""),
        ),
    [q.data],
  );
  const countOf = (f: Filter) =>
    f === "all"
      ? people.length
      : people.filter((p) => (f === "none" ? !p.role : p.role === f)).length;
  const term = search.trim().toLowerCase();
  const shown = people.filter(
    (p) =>
      (filter === "all" || (filter === "none" ? !p.role : p.role === filter)) &&
      (!term || (p.email ?? "").toLowerCase().includes(term) || (p.phone ?? "").includes(term)),
  );

  const change = useMutation({
    mutationFn: async ({ userId, next }: { userId: string; next: NewsroomRole | "none" }) => {
      if (next !== "none") return roleFn({ data: { userId, role: next, grant: true } });
      // Giving the lowest role first clears whatever the person held, then that one is taken away too.
      await roleFn({ data: { userId, role: "writer", grant: true } });
      return roleFn({ data: { userId, role: "writer", grant: false } });
    },
    onSuccess: (_r, v) => {
      toast.success(v.next === "none" ? "Newsroom access removed" : `Now ${ROLE_LABEL[v.next]}`);
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "The role could not be changed."),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["admin-users"] });
      void qc.invalidateQueries({ queryKey: ["my-newsroom-role"] });
    },
  });

  const filters: Array<{ id: Filter; label: string }> = [
    { id: "all", label: "Everyone" },
    ...ORDER.map((r) => ({ id: r as Filter, label: ROLE_LABEL[r] })),
    { id: "none", label: "No access" },
  ];

  return (
    <section aria-label="Team and roles" className="space-y-4">
      <div className="rounded-2xl border border-border bg-card p-4 shadow-soft">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-base font-bold">Team and roles</h2>
            <p className="text-xs text-muted-foreground">
              Each person holds one newsroom role. Choosing a role replaces the one they had.
            </p>
          </div>
          <label className="relative block w-full sm:w-64">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Search people"
              placeholder="Search by email or phone"
              className="w-full rounded-lg border border-input bg-background py-2 pl-8 pr-3 text-xs"
            />
          </label>
        </div>
        <div role="group" aria-label="Show people by role" className="mt-3 flex flex-wrap gap-1.5">
          {filters.map((f) => (
            <button
              key={f.id}
              type="button"
              aria-pressed={filter === f.id}
              onClick={() => setFilter(f.id)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
                filter === f.id
                  ? "border-foreground bg-foreground text-background"
                  : "border-border bg-surface text-muted-foreground hover:text-foreground"
              }`}
            >
              {f.label} <span className="tabular-nums opacity-70">{countOf(f.id)}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-border bg-card shadow-soft">
        {q.isLoading ? (
          <div className="grid place-items-center p-10">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : q.isError ? (
          <p role="alert" className="p-4 text-sm">
            {q.error instanceof Error ? q.error.message : "The team could not be loaded."}
          </p>
        ) : shown.length === 0 ? (
          <p className="p-6 text-center text-sm text-muted-foreground">No one matches.</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="border-b border-border bg-muted/50 text-left text-[11px] uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-4 py-2.5 font-semibold">Person</th>
                <th className="px-4 py-2.5 font-semibold">Role</th>
                <th className="px-4 py-2.5 font-semibold">Joined</th>
                <th className="px-4 py-2.5 font-semibold">Last signed in</th>
                <th className="px-4 py-2.5 text-right font-semibold">Change role</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((p) => {
                const name = p.email ?? p.phone ?? "Unnamed account";
                const busy = change.isPending && change.variables?.userId === p.id;
                return (
                  <tr key={p.id} className="border-b border-border/50 last:border-0">
                    <td className="px-4 py-3">
                      <p className="font-medium">{name}</p>
                      {p.email && p.phone ? (
                        <p className="text-xs text-muted-foreground">{p.phone}</p>
                      ) : null}
                    </td>
                    <td className="px-4 py-3">
                      {p.role ? (
                        <span
                          title={ROLE_SUMMARY[p.role]}
                          className={`inline-flex rounded-full border px-2 py-0.5 text-xs font-semibold ${BADGE[p.role]}`}
                        >
                          {ROLE_LABEL[p.role]}
                        </span>
                      ) : (
                        <span className="text-xs text-muted-foreground">No newsroom access</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-xs text-muted-foreground">
                      {day(p.created_at)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-xs text-muted-foreground">
                      {day(p.last_sign_in_at)}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-2">
                        {busy && (
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
                        )}
                        <select
                          aria-label={`Role for ${name}`}
                          value={p.role ?? "none"}
                          disabled={busy}
                          onChange={(e) => {
                            const next = e.target.value as NewsroomRole | "none";
                            if (
                              next === "none" &&
                              !window.confirm(`Remove newsroom access for ${name}?`)
                            )
                              return;
                            change.mutate({ userId: p.id, next });
                          }}
                          className="rounded-lg border border-input bg-background px-2 py-1.5 text-xs disabled:opacity-60"
                        >
                          {ORDER.map((r) => (
                            <option key={r} value={r}>
                              {ROLE_LABEL[r]}
                            </option>
                          ))}
                          <option value="none">No newsroom access</option>
                        </select>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {ORDER.map((r) => (
          <div key={r} className="rounded-xl border border-border bg-card p-3">
            <p className="text-xs font-bold">{ROLE_LABEL[r]}</p>
            <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
              {ROLE_SUMMARY[r]}
            </p>
          </div>
        ))}
      </div>
    </section>
  );
}
