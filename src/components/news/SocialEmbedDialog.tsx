import { useState } from "react";
import { AtSign } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  EMBED_PLATFORMS,
  embedMarker,
  platformFromUrl,
  type EmbedPlatform,
} from "@/lib/newsroom/embeds";

/** Editor tool: drop an attributed social post into the article body. */
export function SocialEmbedDialog({ onInsert }: { onInsert: (marker: string) => void }) {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState("");
  const [platform, setPlatform] = useState<EmbedPlatform>("x");
  const [author, setAuthor] = useState("");
  const [text, setText] = useState("");

  const valid = /^https?:\/\/\S+$/i.test(url.trim());

  const insert = () => {
    onInsert(embedMarker({ platform, url: url.trim(), author, text }));
    setOpen(false);
    setUrl("");
    setAuthor("");
    setText("");
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" size="sm">
          <AtSign className="mr-1.5 h-4 w-4" /> Embed social post
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Embed a social post</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="embed-url">Post URL</Label>
            <Input
              id="embed-url"
              type="url"
              placeholder="https://x.com/..."
              value={url}
              onChange={(e) => {
                setUrl(e.target.value);
                if (e.target.value) setPlatform(platformFromUrl(e.target.value));
              }}
            />
          </div>
          <div className="space-y-2">
            <Label>Platform</Label>
            <Select value={platform} onValueChange={(v) => setPlatform(v as EmbedPlatform)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {EMBED_PLATFORMS.map((p) => (
                  <SelectItem key={p.value} value={p.value}>
                    {p.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="embed-author">Author / handle (attribution)</Label>
            <Input
              id="embed-author"
              placeholder="@handle or full name"
              value={author}
              onChange={(e) => setAuthor(e.target.value)}
              maxLength={120}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="embed-text">Quoted post text</Label>
            <Textarea
              id="embed-text"
              rows={4}
              maxLength={400}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </div>
          <Button type="button" onClick={insert} disabled={!valid}>
            Insert into article
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
