import { Copy, Quote } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { buildCitation } from "@/lib/citation";

type Props = {
  title: string;
  slug: string;
  publishedAt?: string | null;
  author?: string | null;
  className?: string;
};

/** Ready-made credit other sites can paste, always linking back to the story. */
export function CiteThisStory({ title, slug, publishedAt, author, className }: Props) {
  const citation = buildCitation({
    title,
    slug,
    publishedAt: publishedAt ?? null,
    author: author ?? null,
  });

  const copy = async (value: string, done: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(done);
    } catch {
      toast.error("Could not copy. Select the text and copy it instead.");
    }
  };

  return (
    <section
      className={`rounded-md border border-border bg-card p-5 ${className ?? ""}`}
      aria-labelledby="cite-this-story"
    >
      <h2
        id="cite-this-story"
        className="flex items-center gap-2 text-sm font-extrabold uppercase tracking-[0.18em] text-foreground"
      >
        <Quote className="h-4 w-4 text-brand" aria-hidden="true" />
        Cite this story
      </h2>
      <p className="mt-2 text-sm text-muted-foreground">
        Quoting our reporting or figures? Please credit Mwenendo and link to this page.
      </p>
      <p className="mt-3 select-all break-words rounded border border-border bg-background px-3 py-2 text-sm leading-6 text-foreground">
        {citation.text}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={() => copy(citation.text, "Citation copied")}>
          <Copy className="mr-1.5 h-4 w-4" /> Copy citation
        </Button>
        <Button variant="outline" size="sm" onClick={() => copy(citation.html, "Link code copied")}>
          <Copy className="mr-1.5 h-4 w-4" /> Copy link for a website
        </Button>
      </div>
    </section>
  );
}
