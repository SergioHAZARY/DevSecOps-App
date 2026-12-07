"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowRight, ExternalLink, Loader2, Paperclip, Send, Settings, Sparkles, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogDescription, DialogTitle, DialogTrigger, SheetContent } from "@/components/ui/dialog";
import { ask, rankDocs, type AssistantAnswer, type AssistantDoc } from "@/lib/assistant";
import { computeAnswer } from "@/lib/answerers";
import { extractFile, isSupported, type Attachment } from "@/lib/extract";
import { askLlm, defaultModel, DEFAULT_PROXY_URL, type LlmSettings, type Provider } from "@/lib/llm";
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
  exactAnswer: string;
  related: string;
  settings: string;
  online: string;
  offline: string;
  aiThinking: string;
  aiError: string;
  enableOnlineTitle: string;
  enableOnlineHelp: string;
  apiKeyLabel: string;
  apiKeyPlaceholder: string;
  modelLabel: string;
  webSearchLabel: string;
  save: string;
  remove: string;
  getKey: string;
  offlineBanner: string;
  enable: string;
  provider: string;
  providerAnthropic: string;
  providerGemini: string;
  providerOpenai: string;
  proxyLabel: string;
  proxyHelp: string;
  attach: string;
  reading: string;
  fileError: string;
  imageNeedsOnline: string;
  fileOfflineNote: string;
}

interface Message {
  role: "user" | "assistant";
  file?: string; // attached file name shown on the user bubble
  exact?: string; // direct computed answer (e.g. a base conversion)
  steps?: string;
  text?: string; // prose answer (from the AI or from the courses)
  pending?: boolean; // online AI in flight
  error?: boolean;
  offlineMiss?: boolean; // nothing found and no key/offline
  fileNote?: boolean; // offline answer about an attached file (retrieval only)
  sources?: AssistantAnswer["sources"];
}

const LS = {
  key: "assistant.apiKey",
  model: "assistant.model",
  web: "assistant.web",
  history: "assistant.history",
  provider: "assistant.provider",
  proxy: "assistant.proxyUrl",
};

function loadSettings(): LlmSettings {
  try {
    const provider = (localStorage.getItem(LS.provider) as Provider) || "anthropic";
    return {
      provider,
      apiKey: localStorage.getItem(LS.key) ?? "",
      model: localStorage.getItem(LS.model) || defaultModel(provider),
      webSearch: localStorage.getItem(LS.web) !== "0",
      // per-device override, else the proxy baked in at build time (works on web + app)
      proxyUrl: localStorage.getItem(LS.proxy) ?? DEFAULT_PROXY_URL,
    };
  } catch {
    return { provider: "anthropic", apiKey: "", model: defaultModel("anthropic"), webSearch: true, proxyUrl: DEFAULT_PROXY_URL };
  }
}

/**
 * Offline-first AI assistant. It answers from the course corpus
 * (public/assistant/<locale>.json, precached) with on-device retrieval and
 * exact computed answers (base conversions), giving the answer first, then the
 * source lessons. If the user saved their own Anthropic API key and is online,
 * it also writes a direct answer and can web-search questions outside the
 * courses — the key stays on the device and is sent only to Anthropic.
 */
export function Assistant({ locale, t }: { locale: Locale; t: AssistantStrings }) {
  const [open, setOpen] = React.useState(false);
  const [docs, setDocs] = React.useState<AssistantDoc[] | null>(null);
  const [input, setInput] = React.useState("");
  const [messages, setMessages] = React.useState<Message[]>([]);
  const [settings, setSettings] = React.useState<LlmSettings>({ provider: "anthropic", apiKey: "", model: defaultModel("anthropic"), webSearch: true, proxyUrl: DEFAULT_PROXY_URL });
  const [showSettings, setShowSettings] = React.useState(false);
  const [hydrated, setHydrated] = React.useState(false);
  const [attachment, setAttachment] = React.useState<Attachment | null>(null);
  const [fileBusy, setFileBusy] = React.useState(false);
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const fileRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => setSettings(loadSettings()), []);

  // Load the saved conversation once (it is conserved across reloads, offline too).
  React.useEffect(() => {
    try {
      const raw = localStorage.getItem(LS.history);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) setMessages(parsed as Message[]);
      }
    } catch {
      /* storage unavailable */
    }
    setHydrated(true);
  }, []);

  // Persist the conversation whenever it changes (skip transient "pending" rows).
  React.useEffect(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem(LS.history, JSON.stringify(messages.filter((m) => !m.pending).slice(-80)));
    } catch {
      /* quota / unavailable */
    }
  }, [messages, hydrated]);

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

  const saveSettings = (s: LlmSettings) => {
    setSettings(s);
    try {
      localStorage.setItem(LS.provider, s.provider);
      if (s.apiKey) localStorage.setItem(LS.key, s.apiKey);
      else localStorage.removeItem(LS.key);
      localStorage.setItem(LS.model, s.model || defaultModel(s.provider));
      localStorage.setItem(LS.web, s.webSearch ? "1" : "0");
      if (s.proxyUrl) localStorage.setItem(LS.proxy, s.proxyUrl);
      else localStorage.removeItem(LS.proxy);
    } catch {
      /* storage unavailable */
    }
  };

  const onlineReady = () =>
    typeof navigator !== "undefined" && navigator.onLine && (!!settings.apiKey || !!settings.proxyUrl);

  const onPickFile = async (file: File | undefined) => {
    if (!file) return;
    setFileBusy(true);
    try {
      setAttachment(await extractFile(file));
    } catch {
      setAttachment({ name: file.name, kind: "text", text: "" });
    } finally {
      setFileBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const busy = messages.some((m) => m.pending);

  const submit = async (question: string) => {
    const q = question.trim();
    const att = attachment;
    if ((!q && !att) || busy) return; // one request at a time: avoids racing answers
    setInput("");
    setAttachment(null);
    setShowSettings(false);

    // The retrieval query includes the document text so related lessons surface.
    const retrievalQ = [q, att?.text?.slice(0, 2000)].filter(Boolean).join(" ").trim();
    const compute = q ? computeAnswer(q, locale) : null;
    const offline =
      docs && retrievalQ ? ask(retrievalQ, docs) : ({ found: false, answer: "", sources: [] } as AssistantAnswer);

    setMessages((m) => [...m, { role: "user", text: q, file: att?.name }]);

    if (onlineReady() && docs) {
      setMessages((m) => [...m, { role: "assistant", pending: true, exact: compute?.answer, steps: compute?.steps, sources: offline.sources }]);
      try {
        const ranked = rankDocs(retrievalQ || q, docs);
        const history = messages
          .filter((m): m is Message & { text: string } => typeof m.text === "string" && m.text.trim().length > 0)
          .map((m) => ({ role: m.role, text: m.text }));
        const aiText = await askLlm(q, ranked, settings, locale, history, att ?? undefined);
        setMessages((m) => replaceLast(m, { role: "assistant", exact: compute?.answer, steps: compute?.steps, text: aiText, sources: offline.sources }));
      } catch {
        setMessages((m) =>
          replaceLast(m, {
            role: "assistant",
            exact: compute?.answer,
            steps: compute?.steps,
            text: offline.found ? offline.answer : undefined,
            error: true,
            offlineMiss: !offline.found && !compute && !att,
            sources: offline.sources,
          }),
        );
      }
      return;
    }

    // Offline. An image cannot be analysed without a model/connection.
    if (att?.kind === "image") {
      setMessages((m) => [...m, { role: "assistant", text: t.imageNeedsOnline, sources: [] }]);
      return;
    }
    // Offline with a document: retrieval over its text + a note to connect for a full write-up.
    setMessages((m) => [
      ...m,
      {
        role: "assistant",
        exact: compute?.answer,
        steps: compute?.steps,
        text: offline.found ? offline.answer : undefined,
        offlineMiss: !offline.found && !compute && !att,
        fileNote: !!att,
        sources: offline.sources,
      },
    ]);
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button
          type="button"
          aria-label={t.open}
          className="fixed right-4 z-40 flex h-14 items-center gap-2 rounded-full bg-primary px-4 text-primary-foreground shadow-lg transition-transform hover:scale-105 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          style={{ bottom: "max(1rem, env(safe-area-inset-bottom))" }}
        >
          <Sparkles className="size-5" aria-hidden="true" />
          <span className="hidden font-semibold sm:inline">{t.open}</span>
        </button>
      </DialogTrigger>
      <SheetContent closeLabel={t.close} side="right" className="flex w-full flex-col p-0 sm:max-w-md">
        <div className="flex items-start justify-between gap-2 border-b px-4 py-3 pr-12">
          <div className="min-w-0">
            <DialogTitle className="flex items-center gap-2 text-base font-semibold">
              <Sparkles className="size-4 text-primary" aria-hidden="true" />
              {t.title}
            </DialogTitle>
            <DialogDescription className="text-xs">
              {settings.apiKey || settings.proxyUrl ? t.online : t.subtitle}
            </DialogDescription>
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            {messages.length > 0 && (
              <button
                type="button"
                onClick={() => setMessages([])}
                aria-label={t.clear}
                title={t.clear}
                className="flex size-9 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <Trash2 className="size-4" aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowSettings((s) => !s)}
              aria-label={t.settings}
              aria-pressed={showSettings}
              className="flex size-9 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <Settings className="size-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {showSettings ? (
          <SettingsPanel t={t} settings={settings} onSave={saveSettings} onClose={() => setShowSettings(false)} />
        ) : (
          <div ref={scrollRef} className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
            {!settings.apiKey && !settings.proxyUrl && (
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-primary/30 bg-primary/5 p-2.5 text-xs">
                <span className="min-w-0 flex-1">{t.offlineBanner}</span>
                <Button type="button" size="sm" className="h-8 shrink-0" onClick={() => setShowSettings(true)}>
                  {t.enable}
                </Button>
              </div>
            )}
            {messages.length === 0 && (
              <>
                <div className="rounded-lg bg-muted/60 p-3 text-sm">{t.welcome}</div>
                <div className="flex flex-wrap gap-2">
                  {t.suggestions.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => submit(s)}
                      className="inline-flex min-h-10 items-center rounded-full border px-3 py-1.5 text-left text-xs hover:border-primary hover:bg-accent"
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
                  {m.file && (
                    <span className="mb-1 flex items-center gap-1 text-xs opacity-90">
                      <Paperclip className="size-3" aria-hidden="true" />
                      {m.file}
                    </span>
                  )}
                  {m.text}
                </div>
              ) : (
                <div key={i} className="max-w-[92%] space-y-2">
                  {m.exact && (
                    <div className="rounded-lg border border-primary/40 bg-primary/5 px-3 py-2">
                      <p className="text-[0.7rem] font-semibold uppercase tracking-wide text-primary">{t.exactAnswer}</p>
                      <p className="mt-0.5 font-mono text-sm font-semibold">{m.exact}</p>
                      {m.steps && <p className="mt-1 text-xs text-muted-foreground">{m.steps}</p>}
                    </div>
                  )}

                  {m.pending && (
                    <p className="flex items-center gap-2 text-xs text-muted-foreground">
                      <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                      {t.aiThinking}
                    </p>
                  )}

                  {m.text && (
                    <div className="whitespace-pre-wrap rounded-lg rounded-bl-sm border bg-card px-3 py-2 text-sm leading-relaxed">{m.text}</div>
                  )}

                  {m.offlineMiss && !m.pending && (
                    <div className="rounded-lg border bg-card px-3 py-2 text-sm">
                      <p>{t.notFound}</p>
                      <p className="mt-1 text-xs text-muted-foreground">{t.onlineHint}</p>
                    </div>
                  )}
                  {m.error && <p className="px-1 text-xs text-muted-foreground">{t.aiError}</p>}
                  {m.fileNote && <p className="px-1 text-xs text-muted-foreground">{t.fileOfflineNote}</p>}

                  {m.sources && m.sources.length > 0 && (
                    <div className="px-1">
                      <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t.related}</p>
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
        )}

        {!showSettings && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              submit(input);
            }}
            className="border-t p-3"
          >
            {(attachment || fileBusy) && (
              <div className="mb-2 flex items-center gap-2 rounded-md border bg-muted/50 px-2 py-1.5 text-xs">
                {fileBusy ? (
                  <Loader2 className="size-3.5 shrink-0 animate-spin" aria-hidden="true" />
                ) : (
                  <Paperclip className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
                )}
                <span className="min-w-0 flex-1 truncate">{fileBusy ? t.reading : attachment?.name}</span>
                {attachment && !fileBusy && (
                  <button
                    type="button"
                    onClick={() => setAttachment(null)}
                    aria-label={t.close}
                    className="flex size-7 shrink-0 items-center justify-center rounded hover:bg-accent"
                  >
                    <X className="size-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            )}
            <div className="flex items-center gap-2">
              <input
                ref={fileRef}
                type="file"
                className="hidden"
                onChange={(e) => onPickFile(e.target.files?.[0])}
                accept=".pdf,.docx,.xlsx,.pptx,.txt,.md,.csv,.json,.py,.js,.ts,.tsx,.java,.c,.cpp,.cs,.go,.rs,.php,.rb,.sh,.sql,.yml,.yaml,.toml,.ini,.html,.css,.xml,image/*"
              />
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="size-11 shrink-0"
                aria-label={t.attach}
                title={t.attach}
                disabled={fileBusy}
                onClick={() => fileRef.current?.click()}
              >
                <Paperclip className="size-4" aria-hidden="true" />
              </Button>
              <input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder={t.placeholder}
                aria-label={t.placeholder}
                className="h-11 min-w-0 flex-1 rounded-md border bg-background px-3 text-sm focus-visible:ring-2 focus-visible:ring-ring"
              />
              <Button
                type="submit"
                size="icon"
                className="size-11 shrink-0"
                aria-label={t.send}
                disabled={(!input.trim() && !attachment) || fileBusy || busy}
              >
                {busy ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Send className="size-4" aria-hidden="true" />}
              </Button>
            </div>
          </form>
        )}
      </SheetContent>
    </Dialog>
  );
}

// Replace the pending bubble specifically (not blindly the last item), so a
// cleared conversation or any ordering can't corrupt an unrelated message.
function replaceLast(list: Message[], msg: Message): Message[] {
  let i = -1;
  for (let k = list.length - 1; k >= 0; k--) if (list[k].pending) { i = k; break; }
  if (i === -1) return [...list, msg];
  const copy = list.slice();
  copy[i] = msg;
  return copy;
}

function SettingsPanel({
  t,
  settings,
  onSave,
  onClose,
}: {
  t: AssistantStrings;
  settings: LlmSettings;
  onSave: (s: LlmSettings) => void;
  onClose: () => void;
}) {
  const [provider, setProvider] = React.useState<Provider>(settings.provider);
  const [apiKey, setApiKey] = React.useState(settings.apiKey);
  const [model, setModel] = React.useState(settings.model);
  const [webSearch, setWebSearch] = React.useState(settings.webSearch);
  const [proxyUrl, setProxyUrl] = React.useState(settings.proxyUrl ?? "");

  const keyUrl =
    provider === "gemini"
      ? "https://aistudio.google.com/apikey"
      : provider === "openai"
        ? "https://platform.openai.com/api-keys"
        : "https://console.anthropic.com/settings/keys";
  const keyPlaceholder = provider === "gemini" ? "AIza…" : provider === "openai" ? "sk-…" : t.apiKeyPlaceholder;

  return (
    <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4 text-sm">
      <div>
        <h3 className="font-semibold">{t.enableOnlineTitle}</h3>
        <p className="mt-1 text-xs text-muted-foreground">{t.enableOnlineHelp}</p>
      </div>

      <label className="block">
        <span className="text-xs font-medium">{t.provider}</span>
        <select
          value={provider}
          onChange={(e) => {
            const p = e.target.value as Provider;
            // move the model field to the new provider's default unless it was customised
            if (!model.trim() || model === defaultModel(provider)) setModel(defaultModel(p));
            setProvider(p);
          }}
          className="mt-1 h-10 w-full rounded-md border bg-background px-3 text-sm focus-visible:ring-2 focus-visible:ring-ring"
        >
          <option value="anthropic">{t.providerAnthropic}</option>
          <option value="gemini">{t.providerGemini}</option>
          <option value="openai">{t.providerOpenai}</option>
        </select>
      </label>

      <label className="block">
        <span className="text-xs font-medium">{t.apiKeyLabel}</span>
        <input
          type="password"
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          placeholder={keyPlaceholder}
          autoComplete="off"
          className="mt-1 h-10 w-full rounded-md border bg-background px-3 font-mono text-sm focus-visible:ring-2 focus-visible:ring-ring"
        />
      </label>

      <label className="block">
        <span className="text-xs font-medium">{t.proxyLabel}</span>
        <input
          value={proxyUrl}
          onChange={(e) => setProxyUrl(e.target.value)}
          placeholder="https://…workers.dev"
          autoComplete="off"
          className="mt-1 h-10 w-full rounded-md border bg-background px-3 font-mono text-sm focus-visible:ring-2 focus-visible:ring-ring"
        />
        <span className="mt-1 block text-[0.7rem] text-muted-foreground">{t.proxyHelp}</span>
      </label>

      <label className="block">
        <span className="text-xs font-medium">{t.modelLabel}</span>
        <input
          value={model}
          onChange={(e) => setModel(e.target.value)}
          placeholder={defaultModel(provider)}
          className="mt-1 h-10 w-full rounded-md border bg-background px-3 font-mono text-sm focus-visible:ring-2 focus-visible:ring-ring"
        />
      </label>

      <label className="flex items-center gap-2">
        <input type="checkbox" checked={webSearch} onChange={(e) => setWebSearch(e.target.checked)} className="size-4" />
        <span className="text-xs font-medium">{t.webSearchLabel}</span>
      </label>

      <a href={keyUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
        {t.getKey}
        <ExternalLink className="size-3" aria-hidden="true" />
      </a>

      <div className="flex gap-2 pt-1">
        <Button
          type="button"
          size="sm"
          onClick={() => {
            onSave({ provider, apiKey: apiKey.trim(), model: model.trim() || defaultModel(provider), webSearch, proxyUrl: proxyUrl.trim() });
            onClose();
          }}
        >
          {t.save}
        </Button>
        {settings.apiKey && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              setApiKey("");
              onSave({ provider, apiKey: "", model: model.trim() || defaultModel(provider), webSearch, proxyUrl: proxyUrl.trim() });
            }}
          >
            {t.remove}
          </Button>
        )}
      </div>
    </div>
  );
}
