"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowRight, Loader2, Send, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogDescription, DialogTitle, DialogTrigger, SheetContent } from "@/components/ui/dialog";
import { ask, type AssistantAnswer, type AssistantDoc } from "@/lib/assistant";
import { localePath } from "@/lib/i18n";
import { asset } from "@/lib/site";
import type { Locale } from "@/lib/types";

export interface AssistantStrings {
  open: string;
  title: string;
  subtitle: string;
  placeholder: string;
  send: string;
  thinking: string;
  welcome: string;
  sources: string;
  notFound: string;
  onlineHint: string;
  readMore: string;
  suggestions: string[];
  clear: string;
  close: string;
}

interface Message {
  role: "user" | "assistant";
  text: string;
  found?: boolean;
  sources?: AssistantAnswer["sources"];
}

/**
 * Offline AI assistant. Loads the course corpus (public/assistant/<locale>.json,
 * precached by the service worker) and answers questions from it with on-device
 * retrieval — no network, no API key. When a question falls outside the courses it
 * says so and explains that online research needs a connection and a configured key.
 */
export function Assistant({ locale, t }: { locale: Locale; t: AssistantStrings }) {
  const [open, setOpen] = React.useState(false);
  const [docs, setDocs] = React.useState<AssistantDoc[] | null>(null);
  const [input, setInput] = React.useState("");
  const [messages, setMessages] = React.useState<Message[]>([]);
  const scrollRef = React.useRef<HTMLDivElement>(null);

  // Load the corpus once, the first time the panel opens.
  React.useEffect(() => {
    if (!open || docs !== null) return;
    let cancelled = false;
    fetch(asset(`/assistant/${locale}.json`))
      .then((r) => (r.ok ? r.json() : []))
      .then((data: AssistantDoc[]) => !cancelled && setDocs(data))
      .catch(() => !cancelled && setDocs([]));
    return () => {
      cancelled = true;
    };
  }, [open, docs, locale]);

  React.useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages]);

  const submit = (question: string) => {
    const q = question.trim();
    if (!q) return;
    setInput("");
    const result = docs ? ask(q, docs) : { found: false, answer: "", sources: [] };
    setMessages((m) => [
      ...m,
      { role: "user", text: q },
      { role: "assistant", text: result.found ? result.answer : t.notFound, found: result.found, sources: result.sources },
    ]);
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button
          type="button"
          aria-label={t.open}
          className="fixed bottom-4 right-4 z-40 flex h-14 items-center gap-2 rounded-full bg-primary px-4 text-primary-foreground shadow-lg transition-transform hover:scale-105 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        >
          <Sparkles className="size-5" aria-hidden="true" />
          <span className="hidden font-semibold sm:inline">{t.open}</span>
        </button>
      </DialogTrigger>
      <SheetContent closeLabel={t.close} side="right" className="flex w-full flex-col p-0 sm:max-w-md">
        <div className="border-b px-4 py-3 pr-12">
          <DialogTitle className="flex items-center gap-2 text-base font-semibold">
            <Sparkles className="size-4 text-primary" aria-hidden="true" />
            {t.title}
          </DialogTitle>
          <DialogDescription className="text-xs">{t.subtitle}</DialogDescription>
        </div>

        <div ref={scrollRef} className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
          {messages.length === 0 && (
            <>
              <div className="rounded-lg bg-muted/60 p-3 text-sm">{t.welcome}</div>
              <div className="flex flex-wrap gap-2">
                {t.suggestions.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => submit(s)}
                    className="rounded-full border px-3 py-1.5 text-left text-xs hover:border-primary hover:bg-accent"
                  >
                    {s}
                  </button>
                ))}
              </div>
            </>
          )}

          {messages.map((m, i) =>
            m.role === "user" ? (
              <div key={i} className="ml-auto max-w-[85%] rounded-lg rounded-br-sm bg-primary px-3 py-2 text-sm text-primary-foreground">
                {m.text}
              </div>
            ) : (
              <div key={i} className="max-w-[92%] space-y-2">
                <div className="rounded-lg rounded-bl-sm border bg-card px-3 py-2 text-sm leading-relaxed">{m.text}</div>
                {!m.found && <p className="px-1 text-xs text-muted-foreground">{t.onlineHint}</p>}
                {m.sources && m.sources.length > 0 && (
                  <div className="px-1">
                    <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t.sources}</p>
                    <ul className="space-y-1">
                      {m.sources.map((s) => (
                        <li key={s.url}>
                          <Link
                            href={localePath(locale, s.url)}
                            onClick={() => setOpen(false)}
                            className="group flex items-start gap-1.5 text-sm text-primary hover:underline"
                          >
                            <ArrowRight className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                            <span>
                              {s.title}
                              <span className="block text-xs text-muted-foreground">
                                {s.module} · {s.course}
                              </span>
                            </span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            ),
          )}

          {docs === null && open && (
            <p className="flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
              {t.thinking}
            </p>
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit(input);
          }}
          className="flex items-center gap-2 border-t p-3"
        >
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={t.placeholder}
            aria-label={t.placeholder}
            className="h-11 min-w-0 flex-1 rounded-md border bg-background px-3 text-sm focus-visible:ring-2 focus-visible:ring-ring"
          />
          <Button type="submit" size="icon" className="size-11 shrink-0" aria-label={t.send} disabled={!input.trim()}>
            <Send className="size-4" aria-hidden="true" />
          </Button>
        </form>
      </SheetContent>
    </Dialog>
  );
}
