import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Menu, X, Shield, Newspaper, LayoutDashboard, LogOut } from "lucide-react";
import { useFirebaseAuth } from "@/lib/firebase/auth-context";
import { MwenendoLogo } from "@/components/brand/MwenendoLogo";

const NAV = [
  { to: "/newsroom", label: "Newsroom", icon: LayoutDashboard, adminOnly: true },
  { to: "/news", label: "Website", icon: Newspaper, adminOnly: false },
] as const;

export function SiteHeader() {
  const [open, setOpen] = useState(false);
  const { user, isAdmin, signInWithGoogle, signOutUser } = useFirebaseAuth();
  const authed = Boolean(user);
  const visibleNav = NAV.filter((n) => !n.adminOnly || isAdmin);

  useEffect(() => {
    if (open) {
      const prev = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      return () => {
        document.body.style.overflow = prev;
      };
    }
  }, [open]);

  return (
    <header
      className="sticky top-0 z-50 border-b border-border/60 bg-background/90 backdrop-blur-xl"
      style={{ paddingTop: "env(safe-area-inset-top)" }}
    >
      <div className="mx-auto flex h-14 max-w-7xl items-center gap-3 px-3 sm:h-16 sm:px-6 lg:px-8">
        <button
          aria-label="Open menu"
          className="rounded-md p-1.5 text-foreground md:hidden"
          onClick={() => setOpen(true)}
        >
          <Menu className="h-5 w-5" />
        </button>

        <Link to="/" className="flex min-w-0 items-center gap-2">
          <MwenendoLogo className="h-10 w-10 shrink-0 object-contain" />
        </Link>

        <nav className="ml-4 hidden items-center gap-1 md:flex">
          {visibleNav.map((n) => {
            const Icon = n.icon;
            return (
              <Link
                key={n.to}
                to={n.to}
                activeProps={{ className: "bg-muted text-foreground" }}
                className="inline-flex items-center gap-1.5 rounded-md px-3 py-2 text-sm font-medium text-foreground/80 hover:text-foreground"
              >
                <Icon className="h-4 w-4" /> {n.label}
              </Link>
            );
          })}
        </nav>

        <div className="ml-auto hidden items-center gap-2 md:flex">
          {isAdmin && (
            <Link
              to="/admin"
              className="inline-flex items-center gap-1.5 rounded-md px-3 py-2 text-sm font-medium text-primary hover:bg-primary/10"
            >
              <Shield className="h-4 w-4" /> Admin
            </Link>
          )}
          {authed ? (
            <button
              type="button"
              onClick={() => void signOutUser()}
              className="inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-2 text-sm font-medium hover:bg-muted"
            >
              <LogOut className="h-4 w-4" /> Sign out
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void signInWithGoogle()}
              className="rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground"
            >
              Sign in
            </button>
          )}
        </div>
      </div>

      {open && (
        <div className="fixed inset-0 z-50 bg-background md:hidden">
          <div className="flex h-14 items-center justify-between px-4">
            <MwenendoLogo className="h-10 w-10 object-contain" />
            <button aria-label="Close menu" onClick={() => setOpen(false)} className="p-1.5">
              <X className="h-5 w-5" />
            </button>
          </div>
          <nav className="flex flex-col gap-1 p-4">
            {visibleNav.map((n) => (
              <Link
                key={n.to}
                to={n.to}
                onClick={() => setOpen(false)}
                className="rounded-lg px-3 py-3 text-base font-medium hover:bg-muted"
              >
                {n.label}
              </Link>
            ))}
            {isAdmin && (
              <Link
                to="/admin"
                onClick={() => setOpen(false)}
                className="rounded-lg px-3 py-3 text-base font-medium text-primary hover:bg-muted"
              >
                Admin
              </Link>
            )}
            {authed ? (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  void signOutUser();
                }}
                className="rounded-lg px-3 py-3 text-left text-base font-medium hover:bg-muted"
              >
                Sign out
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  void signInWithGoogle();
                }}
                className="rounded-lg px-3 py-3 text-left text-base font-medium text-primary hover:bg-muted"
              >
                Sign in
              </button>
            )}
          </nav>
        </div>
      )}
    </header>
  );
}
