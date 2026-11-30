// Optional online "AI" layer for the assistant.
// When the user has saved their OWN Anthropic API key and the device is online,
// the assistant can call the Anthropic Messages API directly from the browser
// (anthropic-dangerous-direct-browser-access) to (a) answer the question
// exactly and directly, grounded in the retrieved course excerpts, and
// (b) use the built-in web_search tool for questions outside the courses.
//
// The key is the user's own, stored only in their browser (localStorage) and
// sent only to Anthropic's official endpoint. No key is ever bundled.

import type { AssistantDoc } from "@/lib/assistant";

export interface LlmSettings {
  apiKey: string;
  model: string;
  webSearch: boolean;
}

export const DEFAULT_MODEL = "claude-3-5-haiku-latest";

const ENDPOINT = "https://api.anthropic.com/v1/messages";

function systemPrompt(locale: string): string {
  const lang = locale === "fr" ? "French" : "English";
  return [
    `You are the study assistant of a DevSecOps learning site. Answer in ${lang}.`,
    "Answer the question DIRECTLY and EXACTLY first, in a few clear sentences (or a short computation/code block when relevant).",
    "The course excerpts provided below are your primary source: prefer them when they cover the question, and stay accurate to them.",
    "If the question is NOT covered by the excerpts, you may use web_search to find the exact answer, then answer from what you find.",
    "Be concise and practical. Do not invent lesson names or links; the app shows the sources separately.",
  ].join(" ");
}

/** Build the course-excerpt context block from the top retrieved docs. */
function contextBlock(docs: AssistantDoc[]): string {
  if (docs.length === 0) return "No course excerpt matched this question.";
  return docs
    .slice(0, 3)
    .map((d, i) => `[Excerpt ${i + 1} — ${d.module} / ${d.course} / ${d.title}]\n${d.text.slice(0, 1800)}`)
    .join("\n\n");
}

/**
 * Ask the Anthropic API. Returns the answer text.
 * Throws an Error (with a readable message) on failure so the caller can fall
 * back to the offline retrieval answer.
 */
export interface ChatTurn {
  role: "user" | "assistant";
  text: string;
}

export async function askLlm(
  question: string,
  docs: AssistantDoc[],
  settings: LlmSettings,
  locale: string,
  history: ChatTurn[] = [],
  signal?: AbortSignal,
): Promise<string> {
  // Prior turns give the model conversational memory; the course excerpts are
  // attached to the current question only. Keep the last few turns to bound tokens.
  const priorTurns = history
    .filter((turn) => turn.text && turn.text.trim().length > 0)
    .slice(-12)
    .map((turn) => ({ role: turn.role, content: turn.text }));

  const body: Record<string, unknown> = {
    model: settings.model || DEFAULT_MODEL,
    max_tokens: 1024,
    system: systemPrompt(locale),
    messages: [
      ...priorTurns,
      {
        role: "user",
        content: `Course excerpts:\n${contextBlock(docs)}\n\n---\nQuestion: ${question}`,
      },
    ],
  };
  if (settings.webSearch) {
    body.tools = [{ type: "web_search_20250305", name: "web_search", max_uses: 3 }];
  }

  const res = await fetch(ENDPOINT, {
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

  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const err = await res.json();
      detail = err?.error?.message ?? detail;
    } catch {
      /* ignore */
    }
    throw new Error(detail);
  }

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
