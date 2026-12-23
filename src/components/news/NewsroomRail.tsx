import { Link } from "@tanstack/react-router";
import { useState } from "react";
import {
  BarChart3,
  ChevronsLeft,
  ChevronsRight,
  ImageIcon,
  Inbox,
  Kanban,
  List,
  Menu,
  PenSquare,
  Settings2,
  Share2,
  Tv,
  Users,
  type LucideIcon,
} from "lucide-react";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import {
  ROLE_LABEL,
  can,
  sectionsFor,
  type NewsroomRole,
  type NewsroomSectionId,
} from "@/lib/newsroom/roles";

const ICON: Record<NewsroomSectionId, LucideIcon> = {
  Board: Kanban,
  Articles: List,
  Desk: Inbox,
  Gallery: ImageIcon,
  TV: Tv,
  Distribution: Share2,
  Analytics: BarChart3,
  Settings: Settings2,
  Team: Users,
};

type Props = {
  role: NewsroomRole;
  active: NewsroomSectionId;
  onSelect: (id: NewsroomSectionId) => void;
  /** Small counts shown beside a section, such as articles waiting on a person. */
  counts?: Partial<Record<NewsroomSectionId, number>>;
};

const itemClass = (active: boolean, collapsed: boolean) =>
  `relative flex w-full items-center gap-3 py-2.5 text-left text-[13px] font-medium transition-colors ${collapsed ? "justify-center px-0" : "px-5"} ${
    active
      ? "bg-brand-foreground/10 text-brand-foreground before:absolute before:inset-y-0 before:left-0 before:w-1 before:bg-brand"
      : "text-brand-foreground/60 hover:bg-brand-foreground/5 hover:text-brand-foreground"
  }`;

function RailNav({
  role,
  active,
  onSelect,
  counts,
  collapsed,
  onNavigate,
}: Props & { collapsed: boolean; onNavigate?: () => void }) {
  const sections = sectionsFor(role);
  const groups = [...new Set(sections.map((s) => s.group))];
  const heading = (text: string) =>
    collapsed ? (
      <div className="mx-auto my-2 h-px w-6 bg-brand-foreground/15" aria-hidden />
    ) : (
      <p className="px-5 pb-1 pt-4 text-[10px] font-bold uppercase tracking-[0.18em] text-brand-foreground/40">
        {text}
      </p>
    );
  return (
    <nav aria-label="Newsroom sections" className="py-2">
      {groups.map((group) => (
        <div key={group}>
          {heading(group)}
          {sections
            .filter((s) => s.group === group)
            .map((s) => {
              const Icon = ICON[s.id];
              const count = counts?.[s.id] ?? 0;
              return (
                <button
                  key={s.id}
                  type="button"
                  title={collapsed ? s.label : undefined}
                  aria-label={s.label}
                  aria-current={active === s.id ? "page" : undefined}
                  onClick={() => {
                    onSelect(s.id);
                    onNavigate?.();
                  }}
                  className={itemClass(active === s.id, collapsed)}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  {!collapsed && <span className="min-w-0 flex-1 truncate">{s.label}</span>}
                  {!collapsed && count > 0 && (
                    <span className="rounded-full bg-brand px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-brand-foreground">
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          {group === "Editorial" && can(role, "writeDrafts") && (
            <Link
              to="/news/new"
              aria-label="New article"
              title={collapsed ? "New article" : undefined}
              className={itemClass(false, collapsed)}
            >
              <PenSquare className="h-4 w-4 shrink-0" />
              {!collapsed && <span className="truncate">New article</span>}
            </Link>
          )}
        </div>
      ))}
    </nav>
  );
}

/** The newsroom's left navigation: one list of sections, showing only those the person's role may open. */
export function NewsroomRail(props: Props) {
  const [collapsed, setCollapsed] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const current = sectionsFor(props.role).find((s) => s.id === props.active);
  return (
    <>
      {/* Phones and tablets: a bar that opens the same list in a drawer. */}
      <div className="mb-4 flex items-center gap-3 rounded-xl bg-brand-ink px-3 py-2 text-brand-foreground lg:hidden">
        <Sheet open={drawer} onOpenChange={setDrawer}>
          <SheetTrigger asChild>
            <button
              type="button"
              className="inline-flex items-center gap-2 rounded-lg border border-brand-foreground/20 px-3 py-2 text-xs font-semibold"
            >
              <Menu className="h-4 w-4" /> Sections
            </button>
          </SheetTrigger>
          <SheetContent
            side="left"
            className="w-72 overflow-y-auto border-0 bg-brand-ink p-0 text-brand-foreground"
          >
            <SheetHeader className="border-b border-brand-foreground/10 px-5 py-4 text-left">
              <SheetTitle className="font-display text-base font-black uppercase text-brand-foreground">
                Newsroom
              </SheetTitle>
            </SheetHeader>
            <RailNav {...props} collapsed={false} onNavigate={() => setDrawer(false)} />
          </SheetContent>
        </Sheet>
        <p className="min-w-0 truncate text-sm font-semibold">{current?.label ?? "Newsroom"}</p>
      </div>

      <aside
        data-testid="newsroom-rail"
        className={`hidden shrink-0 self-start overflow-hidden rounded-2xl bg-brand-ink text-brand-foreground shadow-soft lg:sticky lg:top-5 lg:block ${collapsed ? "w-14" : "w-60"}`}
      >
        <div
          className={`flex items-center border-b border-brand-foreground/10 py-4 ${collapsed ? "justify-center px-0" : "justify-between px-5"}`}
        >
          {!collapsed && (
            <div className="min-w-0">
              <p className="font-display text-base font-black uppercase leading-none">Newsroom</p>
              <p className="mt-1 truncate text-[11px] text-brand-foreground/50">
                {ROLE_LABEL[props.role]}
              </p>
            </div>
          )}
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            aria-label={collapsed ? "Expand the menu" : "Collapse the menu"}
            className="grid h-7 w-7 place-items-center rounded-md text-brand-foreground/60 hover:bg-brand-foreground/10 hover:text-brand-foreground"
          >
            {collapsed ? (
              <ChevronsRight className="h-4 w-4" />
            ) : (
              <ChevronsLeft className="h-4 w-4" />
            )}
          </button>
        </div>
        <div className="max-h-[calc(100vh-7.5rem)] overflow-y-auto">
          <RailNav {...props} collapsed={collapsed} />
        </div>
      </aside>
    </>
  );
}
