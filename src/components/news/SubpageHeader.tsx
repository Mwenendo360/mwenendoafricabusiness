import { Link } from "@tanstack/react-router";
import { MwenendoLogo } from "@/components/brand/MwenendoLogo";
import { AdminNewsroomLink } from "@/components/site/AdminNewsroomLink";

type NavItem = {
  label: string;
  to:
    | "/news"
    | "/news/about"
    | "/news/editorial-policy"
    | "/news/privacy"
    | "/news/terms"
    | "/news/corrections"
    | "/news/advertise";
};

const LINKS: NavItem[] = [
  { label: "Home", to: "/news" },
  { label: "About", to: "/news/about" },
  { label: "Editorial Policy", to: "/news/editorial-policy" },
  { label: "Privacy", to: "/news/privacy" },
  { label: "Terms", to: "/news/terms" },
];

export function SubpageHeader({ current }: { current: NavItem["to"] }) {
  return (
    <header className="border-b-2 border-foreground/10 bg-background">
      <div className="mx-auto flex max-w-[1500px] items-center justify-between gap-4 px-4 py-4 sm:px-6 lg:px-8">
        <Link to="/news" aria-label="Mwenendo home" className="flex items-center gap-2">
          <MwenendoLogo className="h-12 w-12 object-contain" />
        </Link>
        <div className="flex flex-wrap items-center gap-4">
          <nav className="flex flex-wrap items-center gap-4 text-sm">
            {LINKS.map((item) => (
              <Link
                key={item.to}
                to={item.to}
                className={
                  current === item.to
                    ? "font-semibold text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }
              >
                {item.label}
              </Link>
            ))}
          </nav>
          <AdminNewsroomLink />
        </div>
      </div>
    </header>
  );
}
