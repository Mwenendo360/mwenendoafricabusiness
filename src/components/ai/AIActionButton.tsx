import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Sparkles, Loader2, Copy } from "lucide-react";
import { toast } from "sonner";
import { useServerFn } from "@tanstack/react-start";
import { aiSummarize, aiTranslate, aiQA, aiRewrite } from "@/lib/ai.functions";
import { aiPausedMessage, useAiAvailability } from "@/hooks/use-ai-availability";

const LANGS = [
  "English",
  "Spanish",
  "French",
  "German",
  "Italian",
  "Portuguese",
  "Polish",
  "Turkish",
  "Russian",
  "Dutch",
  "Arabic",
  "Chinese",
  "Japanese",
  "Korean",
  "Hindi",
  "Swahili",
];

interface Props {
  // The text the actions operate on.
  text: string;
  // Optional context label shown in toasts.
  contextLabel?: string;
  // Called when an action produces new text the caller may want to use.
  onResult?: (action: "summarize" | "translate" | "rewrite", text: string) => void;
  className?: string;
  size?: "sm" | "default" | "lg";
  variant?: "default" | "outline" | "ghost" | "secondary";
  // Which actions to enable.
  actions?: Array<"summarize" | "translate" | "qa" | "rewrite">;
}

export function AIActionButton({
  text,
  onResult,
  className,
  size = "sm",
  variant = "outline",
  actions = ["summarize", "translate", "qa", "rewrite"],
}: Props) {
  const summarizeFn = useServerFn(aiSummarize);
  const translateFn = useServerFn(aiTranslate);
  const qaFn = useServerFn(aiQA);
  const rewriteFn = useServerFn(aiRewrite);

  const [busy, setBusy] = useState(false);
  // AI help can be paused (credits exhausted or the provider is refusing
  // calls). The button says so plainly instead of failing on click.
  const ai = useAiAvailability();

  // Modal state
  const [open, setOpen] = useState<null | "translate" | "qa" | "rewrite" | "result">(null);
  const [language, setLanguage] = useState("Spanish");
  const [question, setQuestion] = useState("");
  const [instruction, setInstruction] = useState("");
  const [resultText, setResultText] = useState("");
  const [resultTitle, setResultTitle] = useState("");

  const ensureText = () => {
    const t = (text ?? "").trim();
    if (t.length < 20) {
      toast.error("Add more text before using AI actions");
      return null;
    }
    return t;
  };

  const runSummarize = async () => {
    const t = ensureText();
    if (!t) return;
    setBusy(true);
    try {
      const { summary } = await summarizeFn({ data: { text: t, style: "bullets", maxWords: 140 } });
      setResultTitle("Summary");
      setResultText(summary);
      setOpen("result");
      onResult?.("summarize", summary);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Summarize failed");
    } finally {
      setBusy(false);
    }
  };

  const runTranslate = async () => {
    const t = ensureText();
    if (!t) return;
    setBusy(true);
    try {
      const { translation } = await translateFn({
        data: { text: t, targetLang: language, preserveFormatting: true },
      });
      setResultTitle(`Translation → ${language}`);
      setResultText(translation);
      setOpen("result");
      onResult?.("translate", translation);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Translate failed");
    } finally {
      setBusy(false);
    }
  };

  const runQA = async () => {
    const t = ensureText();
    if (!t) return;
    if (question.trim().length < 3) {
      toast.error("Type a question");
      return;
    }
    setBusy(true);
    try {
      const { answer } = await qaFn({ data: { context: t, question: question.trim() } });
      setResultTitle("Answer");
      setResultText(answer);
      setOpen("result");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Q&A failed");
    } finally {
      setBusy(false);
    }
  };

  const runRewrite = async () => {
    const t = ensureText();
    if (!t) return;
    if (instruction.trim().length < 3) {
      toast.error("Describe the rewrite");
      return;
    }
    setBusy(true);
    try {
      const { rewritten } = await rewriteFn({ data: { text: t, instruction: instruction.trim() } });
      setResultTitle("Rewritten");
      setResultText(rewritten);
      setOpen("result");
      onResult?.("rewrite", rewritten);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Rewrite failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            size={size}
            variant={variant}
            className={className}
            disabled={busy || !ai.available}
            title={ai.available ? undefined : aiPausedMessage(ai)}
          >
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
            <span className="ml-1.5">{ai.available ? "AI" : "AI paused"}</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuLabel>AI actions</DropdownMenuLabel>
          <DropdownMenuSeparator />
          {actions.includes("summarize") && (
            <DropdownMenuItem onSelect={runSummarize}>Summarize</DropdownMenuItem>
          )}
          {actions.includes("translate") && (
            <DropdownMenuItem onSelect={() => setOpen("translate")}>Translate…</DropdownMenuItem>
          )}
          {actions.includes("qa") && (
            <DropdownMenuItem onSelect={() => setOpen("qa")}>Ask a question…</DropdownMenuItem>
          )}
          {actions.includes("rewrite") && (
            <DropdownMenuItem onSelect={() => setOpen("rewrite")}>Rewrite…</DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={open === "translate"} onOpenChange={(v) => !v && setOpen(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Translate</DialogTitle>
            <DialogDescription>Pick a target language.</DialogDescription>
          </DialogHeader>
          <Select value={language} onValueChange={setLanguage}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {LANGS.map((l) => (
                <SelectItem key={l} value={l}>
                  {l}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(null)}>
              Cancel
            </Button>
            <Button onClick={runTranslate} disabled={busy}>
              {busy && <Loader2 className="size-4 animate-spin mr-1.5" />}
              Translate
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={open === "qa"} onOpenChange={(v) => !v && setOpen(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Ask a question</DialogTitle>
            <DialogDescription>Answered strictly from the selected text.</DialogDescription>
          </DialogHeader>
          <Input
            placeholder="e.g. What is the main argument?"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(null)}>
              Cancel
            </Button>
            <Button onClick={runQA} disabled={busy}>
              {busy && <Loader2 className="size-4 animate-spin mr-1.5" />}
              Ask
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={open === "rewrite"} onOpenChange={(v) => !v && setOpen(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Rewrite</DialogTitle>
            <DialogDescription>Describe how the text should change.</DialogDescription>
          </DialogHeader>
          <Input
            placeholder="e.g. Make it more concise and formal"
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(null)}>
              Cancel
            </Button>
            <Button onClick={runRewrite} disabled={busy}>
              {busy && <Loader2 className="size-4 animate-spin mr-1.5" />}
              Rewrite
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={open === "result"} onOpenChange={(v) => !v && setOpen(null)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{resultTitle}</DialogTitle>
          </DialogHeader>
          <Textarea value={resultText} readOnly rows={14} />
          <DialogFooter>
            <Button
              variant="outline"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(resultText);
                  toast.success("Copied");
                } catch {
                  toast.error("Copy failed");
                }
              }}
            >
              <Copy className="size-4 mr-1.5" /> Copy
            </Button>
            <Button onClick={() => setOpen(null)}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
