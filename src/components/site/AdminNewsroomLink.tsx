import { Link } from "@tanstack/react-router";
import { LayoutDashboard } from "lucide-react";
import { useFirebaseAuth } from "@/lib/firebase/auth-context";

/**
 * Newsroom shortcut in the public masthead. Only admins ever see it.
 */
export function AdminNewsroomLink({
  className = "",
  onClick,
}: {
  className?: string;
  onClick?: () => void;
}) {
  const { isAdmin } = useFirebaseAuth();

  if (!isAdmin) return null;

  return (
    <Link
      to="/newsroom"
      title="Newsroom CMS"
      onClick={onClick}
      className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-brand/40 bg-brand/5 px-2.5 text-xs font-bold uppercase tracking-wider text-brand shadow-sm transition hover:bg-brand hover:text-brand-foreground sm:px-3.5 ${className}`}
    >
      <LayoutDashboard className="h-3.5 w-3.5" aria-hidden="true" />
      <span>Newsroom</span>
    </Link>
  );
}
