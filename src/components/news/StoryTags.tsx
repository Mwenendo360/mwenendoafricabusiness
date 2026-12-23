import { Badge } from "@/components/ui/badge";
import { publicTags } from "@/lib/public-story";

/** The topic tags under a story. Newsroom markers are never shown. */
export function StoryTags({
  tags,
  className = "",
}: {
  tags: string[] | null | undefined;
  className?: string;
}) {
  const shown = publicTags(tags).slice(0, 8);
  if (!shown.length) return null;
  return (
    <ul
      aria-label="Topics"
      className={`flex flex-wrap gap-1.5 border-t border-border pt-6 ${className}`}
    >
      {shown.map((t) => (
        <li key={t}>
          <Badge variant="outline" className="text-[10px]">
            #{t}
          </Badge>
        </li>
      ))}
    </ul>
  );
}
