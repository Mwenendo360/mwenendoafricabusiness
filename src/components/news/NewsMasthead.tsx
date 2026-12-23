import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ChevronDown, Coins, Flame, Globe2, Menu, Newspaper, Play, Search, X } from "lucide-react";
import { MwenendoLogo } from "@/components/brand/MwenendoLogo";
import { AdminNewsroomLink } from "@/components/site/AdminNewsroomLink";
import { ReaderAccountMenu } from "@/components/news/ReaderAccountMenu";
import { Input } from "@/components/ui/input";
import { PRIMARY_CATEGORIES } from "@/lib/news-categories";
import { sectionsFor } from "@/lib/news-taxonomy";
import { COUNTRIES, REGIONS } from "@/lib/news-geography";

export const MASTHEAD_PILLARS = [
  { slug: "african-economy", label: "Economy" },
  { slug: "african-markets", label: "Markets" },
  { slug: "african-entrepreneurs", label: "Entrepreneurs" },
  { slug: "african-business", label: "Corporate Watch" },
  { slug: "african-billionaires", label: "Billionaires Watch" },
  { slug: "african-current-affairs", label: "Current Affairs" },
] as const;

export const FORMAT_FILTERS = [
  { slug: "breaking", label: "Breaking" },
  { slug: "explainer", label: "Explainer" },
  { slug: "analysis", label: "Analysis" },
  { slug: "opinion", label: "Opinion" },
  { slug: "fact-check", label: "Fact-Check" },
] as const;

const FEATURED_COUNTRIES = [
  { slug: "kenya", label: "Kenya" },
  { slug: "tanzania", label: "Tanzania" },
  { slug: "uganda", label: "Uganda" },
  { slug: "rwanda", label: "Rwanda" },
  { slug: "ethiopia", label: "Ethiopia" },
  { slug: "nigeria", label: "Nigeria" },
  { slug: "ghana", label: "Ghana" },
  { slug: "south-africa", label: "South Africa" },
  { slug: "egypt", label: "Egypt" },
  { slug: "morocco", label: "Morocco" },
];

type Props = {
  search?: string;
  onSearchChange?: (value: string) => void;
  activeCategory?: string | null;
  onSelectCategory?: (slug: string | null) => void;
  activeFormat?: string | null;
  onSelectFormat?: (slug: string | null) => void;
  activeCountry?: string | null;
  onSelectCountry?: (slug: string | null) => void;
  onResetAll?: () => void;
};

export function NewsMasthead({
  search = "",
  onSearchChange,
  activeCategory = null,
  onSelectCategory,
  activeFormat = null,
  onSelectFormat,
  activeCountry = null,
  onSelectCountry,
  onResetAll,
}: Props) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [menuLeft, setMenuLeft] = useState<number>(16);
  const navRef = useRef<HTMLElement>(null);

  const todayLabel = new Intl.DateTimeFormat("en-US", {
    timeZone: "Africa/Nairobi",
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(new Date());

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (navRef.current && !navRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpenMenu(null);
        setMobileOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onEsc);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onEsc);
    };
  }, []);

  useEffect(() => {
    if (!mobileOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [mobileOpen]);

  const toggleMenu = (key: string, el: HTMLElement) => {
    if (openMenu === key) {
      setOpenMenu(null);
      return;
    }
    const navRect = navRef.current?.getBoundingClientRect();
    const btnRect = el.getBoundingClientRect();
    if (navRect) {
      setMenuLeft(Math.max(16, Math.min(btnRect.left - navRect.left, navRect.width - 340)));
    }
    setOpenMenu(key);
  };

  const isTodayActive = !activeCategory && !activeFormat && !activeCountry && !search.trim();
  const activePillarInfo = PRIMARY_CATEGORIES.find((c) => c.slug === openMenu);
  const activePillarSections =
    openMenu && openMenu !== "__countries__" ? sectionsFor(openMenu) : [];

  return (
    <header className="sticky top-0 z-40 border-b-2 border-foreground/90 bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/80">
      {/* Top row: mobile menu, logo, tagline + date, search, alerts */}
      <div className="mx-auto grid max-w-[1500px] grid-cols-[44px_minmax(0,1fr)_auto] items-center gap-2 px-3 py-2 sm:flex sm:justify-between sm:gap-4 sm:px-6 sm:py-3 lg:px-8">
        <button
          type="button"
          onClick={() => setMobileOpen(true)}
          className="grid h-11 w-11 shrink-0 place-items-center rounded-md hover:bg-muted md:hidden"
          aria-label="Open menu"
        >
          <Menu className="h-5 w-5" aria-hidden="true" />
        </button>

        <Link
          to="/news"
          onClick={() => onResetAll?.()}
          className="flex min-w-0 items-center justify-center gap-2.5 sm:justify-start"
          aria-label="Mwenendo home"
        >
          <MwenendoLogo className="h-11 w-11 shrink-0 object-contain sm:h-12 sm:w-12" />
        </Link>

        <div className="hidden text-right text-[11px] uppercase tracking-wider text-muted-foreground sm:block">
          <span className="block font-semibold text-foreground">
            AFRICA BUSINESS &amp; CURRENT AFFAIRS NEWS
          </span>
          <span suppressHydrationWarning>{todayLabel}</span>
        </div>

        <div className="relative hidden w-72 md:block">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            type="search"
            value={search}
            onChange={(e) => onSearchChange?.(e.target.value)}
            placeholder="Search news"
            aria-label="Search news"
            className="h-9 pl-8 pr-7"
          />
          {search && (
            <button
              type="button"
              onClick={() => onSearchChange?.("")}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2 md:gap-3">
          <AdminNewsroomLink />
          <ReaderAccountMenu />
        </div>
      </div>

      {/* Sections Navigation Bar */}
      <nav
        ref={navRef}
        aria-label="Sections"
        className="relative hidden border-y border-border bg-muted/40 md:block"
      >
        <div className="no-scrollbar mx-auto flex max-w-[1500px] items-center gap-1 overflow-x-auto px-4 py-2 sm:px-6 lg:px-8">
          <button
            type="button"
            onClick={() => {
              setOpenMenu(null);
              onResetAll?.();
            }}
            className={`flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-bold uppercase tracking-[0.06em] transition ${
              isTodayActive
                ? "bg-brand text-brand-foreground shadow-sm"
                : "text-muted-foreground hover:bg-muted hover:text-foreground"
            }`}
          >
            <Flame
              className={`h-3.5 w-3.5 ${isTodayActive ? "text-brand-foreground" : "text-brand"}`}
              aria-hidden="true"
            />
            Today
          </button>

          {MASTHEAD_PILLARS.map((pillar) => {
            const active = activeCategory === pillar.slug;
            const expanded = openMenu === pillar.slug;
            return (
              <div key={pillar.slug} data-category-menu="true" className="relative shrink-0">
                <button
                  type="button"
                  aria-expanded={expanded}
                  aria-haspopup="menu"
                  onClick={(e) => toggleMenu(pillar.slug, e.currentTarget)}
                  className={`flex min-h-11 w-full cursor-pointer items-center gap-1.5 rounded-full px-3 py-2 text-[12px] font-bold uppercase tracking-[0.06em] transition md:min-h-0 md:py-1.5 ${
                    active || expanded
                      ? "bg-foreground/10 text-foreground"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground"
                  }`}
                >
                  <Newspaper
                    className={`h-3.5 w-3.5 ${active ? "text-brand" : "text-muted-foreground"}`}
                    aria-hidden="true"
                  />
                  {pillar.slug === "african-billionaires" ? "BILLIONAIRES WATCH" : pillar.label}
                  <ChevronDown
                    className={`h-3 w-3 opacity-70 transition-transform ${expanded ? "rotate-180" : ""}`}
                    aria-hidden="true"
                  />
                </button>
              </div>
            );
          })}

          <span
            aria-hidden="true"
            className="ml-auto mr-1 hidden h-5 w-px shrink-0 self-center bg-border md:block"
          />

          <button
            type="button"
            aria-expanded={openMenu === "__countries__"}
            onClick={(e) => toggleMenu("__countries__", e.currentTarget)}
            className={`group hidden shrink-0 cursor-pointer items-center gap-2 rounded-full px-3 py-1.5 transition-opacity hover:opacity-85 md:flex ${
              activeCountry ? "bg-brand text-brand-foreground" : "bg-foreground text-background"
            }`}
          >
            <span className="text-[12px] font-bold uppercase tracking-[0.06em]">
              {activeCountry
                ? ([...COUNTRIES, ...REGIONS].find((p) => p.slug === activeCountry)?.label ??
                  activeCountry)
                : "Countries"}
            </span>
            <ChevronDown
              className={`h-3.5 w-3.5 transition-transform duration-200 ${
                openMenu === "__countries__" ? "rotate-180" : ""
              }`}
              aria-hidden="true"
            />
          </button>
        </div>

        {/* Pillar Subcategory Dropdown */}
        {openMenu && openMenu !== "__countries__" && (
          <div
            role="menu"
            style={{ left: `${menuLeft}px` }}
            className="absolute top-full z-50 mt-1 w-[340px] rounded-xl border border-border bg-popover p-4 text-popover-foreground shadow-lg"
          >
            <div className="mb-3 flex items-center justify-between border-b border-border pb-2">
              <div>
                <p className="text-xs font-extrabold uppercase tracking-wider text-brand">
                  {activePillarInfo?.label}
                </p>
                {activePillarInfo?.blurb && (
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    {activePillarInfo.blurb}
                  </p>
                )}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-1">
              {activePillarSections.slice(0, 12).map((sec) => (
                <Link
                  key={sec.slug}
                  to="/news/category/$category/$subcategory"
                  params={{ category: openMenu, subcategory: sec.slug }}
                  onClick={() => setOpenMenu(null)}
                  className="rounded-md px-2 py-1.5 text-xs font-medium text-foreground/85 hover:bg-muted hover:text-brand"
                >
                  {sec.label}
                </Link>
              ))}
            </div>
            <div className="mt-3 flex items-center justify-between gap-2 border-t border-border pt-2.5">
              {onSelectCategory && (
                <button
                  type="button"
                  onClick={() => {
                    onSelectCategory(openMenu);
                    setOpenMenu(null);
                  }}
                  className="text-xs font-semibold text-foreground hover:text-brand"
                >
                  Filter front page
                </button>
              )}
              <Link
                to="/news/category/$category"
                params={{ category: openMenu }}
                onClick={() => setOpenMenu(null)}
                className="ml-auto text-xs font-bold text-brand hover:underline"
              >
                Open section →
              </Link>
            </div>
          </div>
        )}

        {/* Countries Dropdown */}
        {openMenu === "__countries__" && (
          <div
            role="menu"
            className="absolute right-4 top-full z-50 mt-1 w-[360px] rounded-xl border border-border bg-popover p-4 text-popover-foreground shadow-lg sm:right-6 lg:right-8"
          >
            <div className="mb-2 flex items-center justify-between border-b border-border pb-2">
              <span className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-foreground">
                <Globe2 className="h-3.5 w-3.5 text-brand" /> Browse by Country &amp; Region
              </span>
              {activeCountry && (
                <button
                  type="button"
                  onClick={() => {
                    onSelectCountry?.(null);
                    setOpenMenu(null);
                  }}
                  className="text-xs font-semibold text-brand hover:underline"
                >
                  Clear
                </button>
              )}
            </div>
            <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
              Key Markets
            </p>
            <div className="grid grid-cols-2 gap-1">
              {FEATURED_COUNTRIES.map((c) => (
                <button
                  key={c.slug}
                  type="button"
                  onClick={() => {
                    onSelectCountry?.(activeCountry === c.slug ? null : c.slug);
                    setOpenMenu(null);
                  }}
                  className={`rounded-md px-2.5 py-1.5 text-left text-xs font-medium transition ${
                    activeCountry === c.slug
                      ? "bg-brand text-brand-foreground"
                      : "hover:bg-muted hover:text-brand"
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>
            <p className="mb-1.5 mt-3 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
              Regions
            </p>
            <div className="flex flex-wrap gap-1.5">
              {[
                ...REGIONS,
                { slug: "africa", label: "Africa" },
                { slug: "world", label: "World" },
              ].map((r) => (
                <button
                  key={r.slug}
                  type="button"
                  onClick={() => {
                    onSelectCountry?.(activeCountry === r.slug ? null : r.slug);
                    setOpenMenu(null);
                  }}
                  className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
                    activeCountry === r.slug
                      ? "border-brand bg-brand text-brand-foreground"
                      : "border-border hover:border-brand hover:text-brand"
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </nav>

      {/* Formats Bar */}
      <nav aria-label="Formats" className="border-t border-border bg-background">
        <div className="no-scrollbar mx-auto flex max-w-[1500px] items-center gap-4 overflow-x-auto px-4 py-0 sm:px-6 sm:py-1.5 lg:px-8">
          <Link
            to="/news/tv"
            className="inline-flex min-h-11 shrink-0 items-center gap-1.5 text-[12px] font-bold text-brand sm:min-h-0"
          >
            <Play className="h-3.5 w-3.5" aria-hidden="true" /> Mwenendo TV
          </Link>

          <span aria-hidden="true" className="h-4 w-px shrink-0 bg-border" />

          <Link
            to="/news/billionaire-index"
            search={{}}
            className="inline-flex min-h-11 shrink-0 items-center gap-1.5 text-[12px] font-bold text-foreground hover:text-brand sm:min-h-0"
          >
            <Coins className="h-3.5 w-3.5 text-brand-accent" aria-hidden="true" /> Billionaire Index
          </Link>

          <span aria-hidden="true" className="h-4 w-px shrink-0 bg-border" />

          <span className="shrink-0 text-[10px] font-bold uppercase tracking-[0.18em] text-muted-foreground">
            Read
          </span>

          {FORMAT_FILTERS.map((fmt) => {
            const active = activeFormat === fmt.slug;
            return (
              <button
                key={fmt.slug}
                type="button"
                onClick={() => onSelectFormat?.(active ? null : fmt.slug)}
                className={`inline-flex min-h-11 shrink-0 cursor-pointer items-center text-[12px] font-semibold tracking-tight transition sm:min-h-0 ${
                  active
                    ? "text-brand underline decoration-2 underline-offset-4"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {fmt.label}
              </button>
            );
          })}
        </div>
      </nav>

      {/* Mobile Navigation Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-background md:hidden">
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <MwenendoLogo className="h-10 w-10 object-contain" />
            <button
              type="button"
              aria-label="Close menu"
              onClick={() => setMobileOpen(false)}
              className="grid h-10 w-10 place-items-center rounded-md hover:bg-muted"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
          <div className="space-y-6 p-4">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                type="search"
                value={search}
                onChange={(e) => onSearchChange?.(e.target.value)}
                placeholder="Search news"
                aria-label="Search news"
                className="pl-9"
              />
            </div>

            <div className="space-y-1">
              <button
                type="button"
                onClick={() => {
                  onResetAll?.();
                  setMobileOpen(false);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-sm font-bold uppercase tracking-wider text-brand hover:bg-muted"
              >
                <Flame className="h-4 w-4" /> Today
              </button>
              {MASTHEAD_PILLARS.map((pillar) => (
                <Link
                  key={pillar.slug}
                  to="/news/category/$category"
                  params={{ category: pillar.slug }}
                  onClick={() => setMobileOpen(false)}
                  className="flex items-center justify-between rounded-lg px-3 py-2.5 text-sm font-semibold text-foreground hover:bg-muted"
                >
                  <span>{pillar.label}</span>
                  <span className="text-xs text-muted-foreground">→</span>
                </Link>
              ))}
            </div>

            <div className="border-t border-border pt-4 space-y-2">
              <AdminNewsroomLink
                onClick={() => setMobileOpen(false)}
                className="w-full justify-center"
              />
              <Link
                to="/news/tv"
                onClick={() => setMobileOpen(false)}
                className="flex items-center gap-2 rounded-lg bg-brand/10 px-3 py-2.5 text-sm font-bold text-brand"
              >
                <Play className="h-4 w-4" /> Mwenendo TV
              </Link>
              <Link
                to="/news/billionaire-index"
                search={{}}
                onClick={() => setMobileOpen(false)}
                className="flex items-center gap-2 rounded-lg bg-muted px-3 py-2.5 text-sm font-bold text-foreground"
              >
                <Coins className="h-4 w-4 text-brand-accent" /> Billionaire Index
              </Link>
            </div>
          </div>
        </div>
      )}
    </header>
  );
}
