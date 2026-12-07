// Optional online "AI" layer for the assistant.
// When the user has saved their OWN API key (Anthropic Claude or Google Gemini)
// and the device is online, the assistant can call that provider directly from
// the browser to (a) answer the question exactly and directly, grounded in the
// retrieved course excerpts, and (b) use a web-search / grounding tool for
// questions outside the courses.
//
// The key is the user's own, stored only in their browser (localStorage) and
// sent only to the provider's official endpoint. No key is ever bundled.

import type { AssistantDoc } from "@/lib/assistant";
import type { Attachment } from "@/lib/extract";

export type Provider = "anthropic" | "gemini" | "openai";

export interface LlmSettings {
  provider: Provider;
  apiKey: string;
  model: string;
  webSearch: boolean;
  // Optional: a serverless proxy URL that holds the key server-side. When set,
  // the browser calls the proxy (no key in the client) instead of the provider.
  proxyUrl?: string;
}

export const DEFAULT_MODELS: Record<Provider, string> = {
  anthropic: "claude-3-5-haiku-latest",
  gemini: "gemini-2.0-flash",
  openai: "gpt-4o-mini",
};

export function defaultModel(provider: Provider): string {
  return DEFAULT_MODELS[provider];
}

/**
 * A proxy URL baked in at build time (NOT a secret — only the URL). When set,
 * BOTH the website and the Android app use it automatically, so the AI works
 * everywhere with no key entered in any client. The real key lives only in the
 * proxy's server-side secret. Set it once via NEXT_PUBLIC_AI_PROXY_URL in the
 * deploy and android workflows.
 */
export const DEFAULT_PROXY_URL: string =
  process.env.NEXT_PUBLIC_AI_PROXY_URL || "https://devsecops-ai-proxy.sergiohazary.workers.dev";

export interface ChatTurn {
  role: "user" | "assistant";
  text: string;
}

function systemPrompt(locale: string): string {
  const lang = locale === "fr" ? "French" : "English";
  return [
    `You are the study assistant of a DevSecOps learning site. Answer in ${lang}.`,
    "Answer the question DIRECTLY and EXACTLY first, in a few clear sentences (or a short computation/code block when relevant).",
    "The course excerpts provided below are your primary source: prefer them when they cover the question, and stay accurate to them.",
    "If the question is NOT covered by the excerpts, you may use web search to find the exact answer, then answer from what you find.",
    "Be concise and practical. Do not invent lesson names or links; the app shows the sources separately.",
  ].join(" ");
}

function contextBlock(docs: AssistantDoc[]): string {
  if (docs.length === 0) return "No course excerpt matched this question.";
  return docs
    .slice(0, 3)
    .map((d, i) => `[Excerpt ${i + 1} — ${d.module} / ${d.course} / ${d.title}]\n${d.text.slice(0, 1800)}`)
    .join("\n\n");
}

function recentTurns(history: ChatTurn[]): ChatTurn[] {
  return history.filter((t) => t.text && t.text.trim().length > 0).slice(-12);
}

function userBlock(question: string, docs: AssistantDoc[], attachment?: Attachment): string {
  const file =
    attachment?.text && attachment.text.trim()
      ? `\n\nAttached file "${attachment.name}" (its extracted content):\n${attachment.text}`
      : "";
  const q = question.trim() || (attachment ? "Summarise and explain the attached file." : "");
  return `Course excerpts:\n${contextBlock(docs)}${file}\n\n---\nQuestion: ${q}`;
}

/**
 * Ask the configured provider. Returns the answer text, or throws a readable
 * Error so the caller can fall back to the offline retrieval answer.
 */
export async function askLlm(
  question: string,
  docs: AssistantDoc[],
  settings: LlmSettings,
  locale: string,
  history: ChatTurn[] = [],
  attachment?: Attachment,
  signal?: AbortSignal,
): Promise<string> {
  // If a proxy URL is configured, the key lives server-side: the browser never
  // sees it. The proxy receives the question + context and returns {text}.
  if (settings.proxyUrl && settings.proxyUrl.trim()) {
    return askProxy(question, docs, settings, locale, history, attachment, signal);
  }
  if (settings.provider === "gemini") return askGemini(question, docs, settings, locale, history, attachment, signal);
  if (settings.provider === "openai") return askOpenAI(question, docs, settings, locale, history, attachment, signal);
  return askAnthropic(question, docs, settings, locale, history, attachment, signal);
}

async function askProxy(
  question: string,
  docs: AssistantDoc[],
  settings: LlmSettings,
  locale: string,
  history: ChatTurn[],
  attachment?: Attachment,
  signal?: AbortSignal,
): Promise<string> {
  // No API key is sent from the browser; the proxy injects it server-side.
  const res = await fetch(settings.proxyUrl as string, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      provider: settings.provider,
      model: settings.model || DEFAULT_MODELS[settings.provider],
      webSearch: settings.webSearch,
      locale,
      system: systemPrompt(locale),
      // Fold any attached document text into `context` so it works even with an
      // older proxy that only forwards context (no Worker redeploy needed for docs).
      context:
        contextBlock(docs) +
        (attachment?.text ? `\n\nAttached file "${attachment.name}":\n${attachment.text}` : ""),
      history: recentTurns(history),
      image: attachment?.imageDataUrl ?? "",
      question,
    }),
    signal,
  });
  if (!res.ok) throw new Error(await errorMessage(res));
  const data = await res.json();
  const text = typeof data?.text === "string" ? data.text.trim() : "";
  if (!text) throw new Error("Empty response");
  return text;
}

async function askOpenAI(
  question: string,
  docs: AssistantDoc[],
  settings: LlmSettings,
  locale: string,
  history: ChatTurn[],
  attachment?: Attachment,
  signal?: AbortSignal,
): Promise<string> {
  // When an image is attached, send it to the vision model as a content array.
  const userContent = attachment?.imageDataUrl
    ? [
        { type: "text", text: userBlock(question, docs, attachment) },
        { type: "image_url", image_url: { url: attachment.imageDataUrl } },
      ]
    : userBlock(question, docs, attachment);
  const body = {
    model: settings.model || DEFAULT_MODELS.openai,
    max_tokens: 1024,
    messages: [
      { role: "system", content: systemPrompt(locale) },
      ...recentTurns(history).map((t) => ({ role: t.role, content: t.text })),
      { role: "user", content: userContent },
    ],
  };
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${settings.apiKey}`,
    },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) throw new Error(await errorMessage(res));
  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content?.trim() ?? "";
  if (!text) throw new Error("Empty response");
  return text;
}

async function askAnthropic(
  question: string,
  docs: AssistantDoc[],
  settings: LlmSettings,
  locale: string,
  history: ChatTurn[],
  attachment?: Attachment,
  signal?: AbortSignal,
): Promise<string> {
  const body: Record<string, unknown> = {
    model: settings.model || DEFAULT_MODELS.anthropic,
    max_tokens: 1024,
    system: systemPrompt(locale),
    messages: [
      ...recentTurns(history).map((t) => ({ role: t.role, content: t.text })),
      { role: "user", content: userBlock(question, docs, attachment) },
    ],
  };
  if (settings.webSearch) {
    body.tools = [{ type: "web_search_20250305", name: "web_search", max_uses: 3 }];
  }

  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": settings.apiKey,
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true",
    },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) throw new Error(await errorMessage(res));
  const data = await res.json();
  const text = Array.isArray(data?.content)
    ? data.content
        .filter((b: { type?: string; text?: string }) => b.type === "text" && typeof b.text === "string")
        .map((b: { text: string }) => b.text)
        .join("\n")
        .trim()
    : "";
  if (!text) throw new Error("Empty response");
  return text;
}

async function askGemini(
  question: string,
  docs: AssistantDoc[],
  settings: LlmSettings,
  locale: string,
  history: ChatTurn[],
  attachment?: Attachment,
  signal?: AbortSignal,
): Promise<string> {
  const model = settings.model || DEFAULT_MODELS.gemini;
  const userParts: Array<Record<string, unknown>> = [{ text: userBlock(question, docs, attachment) }];
  if (attachment?.imageDataUrl) {
    const comma = attachment.imageDataUrl.indexOf(",");
    const meta = attachment.imageDataUrl.slice(5, attachment.imageDataUrl.indexOf(";"));
    userParts.push({ inline_data: { mime_type: meta || "image/png", data: attachment.imageDataUrl.slice(comma + 1) } });
  }
  const body: Record<string, unknown> = {
    system_instruction: { parts: [{ text: systemPrompt(locale) }] },
    generationConfig: { maxOutputTokens: 1024 },
    contents: [
      // Gemini uses the role "model" for the assistant's past turns.
      ...recentTurns(history).map((t) => ({
        role: t.role === "assistant" ? "model" : "user",
        parts: [{ text: t.text }],
      })),
      { role: "user", parts: userParts },
    ],
  };
  if (settings.webSearch) {
    body.tools = [{ google_search: {} }];
  }

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(settings.apiKey)}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) throw new Error(await errorMessage(res));
  const data = await res.json();
  const parts = data?.candidates?.[0]?.content?.parts;
  const text = Array.isArray(parts)
    ? parts
        .map((p: { text?: string }) => p.text ?? "")
        .join("")
        .trim()
    : "";
  if (!text) throw new Error("Empty response");
  return text;
}

async function errorMessage(res: Response): Promise<string> {
  try {
    const err = await res.json();
    return err?.error?.message ?? `HTTP ${res.status}`;
  } catch {
    return `HTTP ${res.status}`;
  }
}
