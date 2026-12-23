import { useState, type FormEvent } from "react";
import { Link, useRouter } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  Bookmark,
  FilePlus2,
  LayoutDashboard,
  Loader2,
  LogIn,
  LogOut,
  Trash2,
  UserCheck,
} from "lucide-react";
import { toast } from "sonner";
import { useFirebaseAuth } from "@/lib/firebase/auth-context";
import {
  getAdminDatabaseCounts,
  listUserBookmarks,
  publishFirestoreArticle,
  toggleUserBookmark,
} from "@/lib/firebase/news";
import { clearPublishedPosts } from "@/lib/news-posts.functions";
import { PRIMARY_CATEGORIES } from "@/lib/news-categories";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

export function ReaderAccountMenu() {
  const { user, authReady, isAdmin, signInWithGoogle, signOutUser } = useFirebaseAuth();
  const queryClient = useQueryClient();
  const router = useRouter();
  const clearPublishedFn = useServerFn(clearPublishedPosts);
  const [open, setOpen] = useState(false);
  const [signingIn, setSigningIn] = useState(false);

  // Admin publish form state
  const [title, setTitle] = useState("");
  const [excerpt, setExcerpt] = useState("");
  const [body, setBody] = useState("");
  const [category, setCategory] = useState("african-business");
  const [coverImageUrl, setCoverImageUrl] = useState("");
  const [publishing, setPublishing] = useState(false);
  const [clearing, setClearing] = useState(false);

  const bookmarksQuery = useQuery({
    queryKey: ["firebase-bookmarks", user?.uid],
    queryFn: () => listUserBookmarks(user!.uid),
    enabled: Boolean(authReady && user?.uid),
  });

  const adminCountsQuery = useQuery({
    queryKey: ["firebase-admin-counts", user?.uid],
    queryFn: () => getAdminDatabaseCounts(),
    enabled: Boolean(authReady && user?.uid && isAdmin && open),
  });

  const handleSignIn = async () => {
    setSigningIn(true);
    try {
      await signInWithGoogle();
      toast.success("Signed in with Google.");
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Sign-in was cancelled.";
      if (!msg.includes("popup-closed-by-user")) {
        toast.error("Could not sign in right now. Please try again.");
      }
    } finally {
      setSigningIn(false);
    }
  };

  const handlePublish = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    if (title.trim().length < 2 || body.trim().length < 10) {
      toast.error("Add a headline and article body before publishing.");
      return;
    }
    setPublishing(true);
    try {
      const res = await publishFirestoreArticle({
        uid: user.uid,
        authorName: user.displayName || "Mwenendo Desk",
        title,
        excerpt,
        body,
        category,
        coverImageUrl,
      });
      toast.success("Article published to Firestore.");
      setTitle("");
      setExcerpt("");
      setBody("");
      setCoverImageUrl("");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["firebase-articles"] }),
        queryClient.invalidateQueries({ queryKey: ["firebase-admin-counts"] }),
        queryClient.invalidateQueries({ queryKey: ["news-published"] }),
      ]);
      await router.invalidate();
      if (res.slug) {
        setOpen(false);
      }
    } catch {
      toast.error("Could not publish article. Check that your account is verified.");
    } finally {
      setPublishing(false);
    }
  };

  const handleClearPublished = async () => {
    if (!user) return;
    setClearing(true);
    try {
      const res = await clearPublishedFn({ data: {} });
      toast.success(
        res.deletedCount > 0
          ? `Cleared ${res.deletedCount} published ${res.deletedCount === 1 ? "article" : "articles"}.`
          : "No published articles left to clear.",
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["firebase-articles"] }),
        queryClient.invalidateQueries({ queryKey: ["firebase-admin-counts"] }),
        queryClient.invalidateQueries({ queryKey: ["news-published"] }),
        queryClient.invalidateQueries({ queryKey: ["newsroom-articles"] }),
        queryClient.invalidateQueries({ queryKey: ["newsroom-board"] }),
      ]);
      await router.invalidate();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Could not clear published articles right now.",
      );
    } finally {
      setClearing(false);
    }
  };

  if (!user) {
    return (
      <button
        type="button"
        onClick={handleSignIn}
        disabled={!authReady || signingIn}
        className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-border px-2.5 text-xs font-bold uppercase tracking-wider text-foreground transition hover:border-brand hover:text-brand disabled:opacity-60 sm:px-3.5"
      >
        {signingIn ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
        ) : (
          <LogIn className="h-3.5 w-3.5 text-brand" aria-hidden="true" />
        )}
        <span className="hidden sm:inline">Sign in</span>
      </button>
    );
  }

  const bookmarks = bookmarksQuery.data ?? [];

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button
          type="button"
          className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-border px-2.5 text-xs font-bold uppercase tracking-wider text-foreground transition hover:border-brand hover:text-brand sm:px-3.5"
          aria-label="Account and saved stories"
        >
          {user.photoURL ? (
            <img src={user.photoURL} alt="" className="h-5 w-5 rounded-full object-cover" />
          ) : (
            <UserCheck className="h-3.5 w-3.5 text-brand" aria-hidden="true" />
          )}
          <span className="hidden max-w-[110px] truncate sm:inline">
            {user.displayName?.split(" ")[0] || "Account"}
          </span>
        </button>
      </DialogTrigger>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-headline text-xl">
            {user.displayName || "Mwenendo Reader"}
          </DialogTitle>
          <DialogDescription className="flex items-center justify-between gap-2 text-xs">
            <span>{user.email}</span>
            <button
              type="button"
              onClick={async () => {
                await signOutUser();
                setOpen(false);
                toast.success("Signed out.");
              }}
              className="inline-flex cursor-pointer items-center gap-1 font-semibold text-brand hover:underline"
            >
              <LogOut className="h-3.5 w-3.5" /> Sign out
            </button>
          </DialogDescription>
        </DialogHeader>

        {/* Saved Stories */}
        <section className="mt-2 space-y-2 border-t border-border pt-4">
          <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-foreground">
            <Bookmark className="h-3.5 w-3.5 text-brand" aria-hidden="true" /> Saved stories (
            {bookmarks.length})
          </h3>
          {bookmarksQuery.isLoading ? (
            <p className="text-xs text-muted-foreground">Loading saved stories…</p>
          ) : bookmarks.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              Save any article while reading to keep it synced to your account.
            </p>
          ) : (
            <ul className="space-y-2">
              {bookmarks.map((bm) => (
                <li
                  key={bm.id}
                  className="flex items-center justify-between gap-2 rounded-md border border-border p-2.5 text-xs"
                >
                  <Link
                    to="/news/$slug"
                    params={{ slug: bm.slug }}
                    onClick={() => setOpen(false)}
                    className="min-w-0 flex-1 font-semibold text-foreground hover:text-brand"
                  >
                    <span className="line-clamp-2">{bm.title}</span>
                  </Link>
                  <button
                    type="button"
                    aria-label={`Remove ${bm.title}`}
                    onClick={async () => {
                      await toggleUserBookmark({
                        uid: user.uid,
                        article: {
                          id: bm.articleId,
                          slug: bm.slug,
                          title: bm.title,
                          category: bm.category,
                        },
                      });
                      await queryClient.invalidateQueries({
                        queryKey: ["firebase-bookmarks", user.uid],
                      });
                    }}
                    className="shrink-0 cursor-pointer p-1 text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Admin Newsroom Desk */}
        {isAdmin && (
          <section className="mt-3 space-y-3 border-t border-border pt-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-brand">
                <FilePlus2 className="h-3.5 w-3.5" aria-hidden="true" /> Newsroom Desk
              </h3>
              {adminCountsQuery.data && (
                <span className="text-[11px] font-medium text-muted-foreground">
                  {adminCountsQuery.data.articlesCount} articles ·{" "}
                  {adminCountsQuery.data.subscribersCount} subscribers
                </span>
              )}
            </div>

            <Link
              to="/newsroom"
              onClick={() => setOpen(false)}
              className="flex w-full items-center justify-center gap-2 rounded-md bg-brand px-3 py-2 text-xs font-bold uppercase tracking-wider text-brand-foreground transition hover:bg-brand/90"
            >
              <LayoutDashboard className="h-3.5 w-3.5" aria-hidden="true" />
              Open Full Newsroom CMS
            </Link>

            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={clearing}
                  className="w-full justify-center gap-2 border-destructive/40 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
                >
                  {clearing ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="h-3.5 w-3.5" />
                  )}
                  Clear all published articles
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Clear all published articles?</AlertDialogTitle>
                  <AlertDialogDescription>
                    This permanently deletes every published article from the live Firestore edition
                    and archives their published lead/story statuses so you can start from scratch.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction
                    onClick={() => void handleClearPublished()}
                    className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                  >
                    Clear all published
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>

            <form onSubmit={handlePublish} className="space-y-2.5">
              <Input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Headline"
                maxLength={200}
                required
              />
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                aria-label="Category pillar"
                className="h-9 w-full rounded-md border border-border bg-background px-3 text-sm text-foreground"
              >
                {PRIMARY_CATEGORIES.map((p) => (
                  <option key={p.slug} value={p.slug}>
                    {p.label}
                  </option>
                ))}
              </select>
              <Input
                value={excerpt}
                onChange={(e) => setExcerpt(e.target.value)}
                placeholder="Standfirst / summary (optional)"
                maxLength={500}
              />
              <Input
                value={coverImageUrl}
                onChange={(e) => setCoverImageUrl(e.target.value)}
                placeholder="Cover image URL (optional)"
                maxLength={2048}
              />
              <Textarea
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder="Article body (Markdown supported)"
                rows={5}
                maxLength={60000}
                required
              />
              <Button
                type="submit"
                disabled={publishing}
                className="w-full bg-brand text-brand-foreground hover:bg-brand/90"
              >
                {publishing && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                Publish to Mwenendo News
              </Button>
            </form>
          </section>
        )}
      </DialogContent>
    </Dialog>
  );
}
