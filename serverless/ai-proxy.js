/**
 * DevSecOps App — AI proxy (Cloudflare Worker).
 *
 * WHY: the website is a 100% static, PUBLIC site. An API key must NEVER be put
 * in the client code or the repo — it would be visible to everyone instantly.
 * This tiny proxy holds the key as a SERVER-SIDE SECRET (set with
 * `wrangler secret put OPENAI_API_KEY`), so the site can offer the AI to
 * everyone with no key entry, and the key never reaches the browser.
 *
 * It accepts the payload the Assistant's proxy mode sends:
 *   { provider, model, webSearch, locale, system, context, history, question }
 * and returns { text }.
 *
 * DEPLOY (once):
 *   1. npm i -g wrangler  &&  wrangler login
 *   2. Put this file in a Worker project (see serverless/README.md).
 *   3. wrangler secret put OPENAI_API_KEY        # paste your key when prompted
 *      (or ANTHROPIC_API_KEY / GEMINI_API_KEY for those providers)
 *   4. wrangler deploy  ->  copy the https://<name>.workers.dev URL
 *   5. In the Assistant (gear), paste that URL in "Proxy URL" and Save.
 *
 * COST NOTE: a public proxy with no auth lets anyone spend your credits.
 * ALLOWED_ORIGINS below restricts calls to your site; keep spend limits on your
 * provider account, and consider adding a shared secret header if needed.
 */

const ALLOWED_ORIGINS = [
  "https://sergiohazary.github.io",
  "http://localhost:3000",
  "https://localhost", // Android WebView (Capacitor default)
  "http://localhost",
  "capacitor://localhost", // iOS WebView (Capacitor)
];

function cors(origin) {
  const allow = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "content-type",
  };
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    if (request.method === "OPTIONS") return new Response(null, { headers: cors(origin) });
    if (request.method !== "POST") return json({ error: "POST only" }, 405, origin);

    // Enforce the origin allowlist SERVER-SIDE (CORS headers alone don't block
    // non-browser clients). Browsers always send Origin on this cross-origin call.
    if (!ALLOWED_ORIGINS.includes(origin)) return json({ error: "forbidden" }, 403, origin);

    // Bound the payload (an attached image is the only large field).
    const raw = await request.text();
    if (raw.length > 8_000_000) return json({ error: "payload too large" }, 413, origin);

    let p;
    try {
      p = JSON.parse(raw);
    } catch {
      return json({ error: "bad json" }, 400, origin);
    }

    // Bound text fields so one call cannot request huge, costly completions.
    p.context = String(p.context || "").slice(0, 40000);
    p.question = String(p.question || "").slice(0, 8000);
    p.system = String(p.system || "").slice(0, 4000);
    p.history = Array.isArray(p.history) ? p.history.slice(-12) : [];

    try {
      const text = await route(p, env);
      return json({ text }, 200, origin);
    } catch (e) {
      // Do not leak raw provider internals; log server-side, return a generic message.
      console.error("proxy error:", e && e.message ? e.message : e);
      return json({ error: "upstream error" }, 502, origin);
    }
  },
};

function json(obj, status, origin) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json", ...cors(origin) },
  });
}

async function route(p, env) {
  const provider = p.provider || "openai";
  if (provider === "openai") return openai(p, env);
  if (provider === "anthropic") return anthropic(p, env);
  if (provider === "gemini") return gemini(p, env);
  throw new Error("unknown provider");
}

function userBlock(p) {
  const file = p.attachmentText ? `\n\nAttached file "${p.attachmentName || "file"}":\n${p.attachmentText}` : "";
  const q = (p.question || "").trim() || (p.attachmentText || p.image ? "Summarise and explain the attached file." : "");
  return `Course excerpts:\n${p.context || "(none)"}${file}\n\n---\nQuestion: ${q}`;
}

async function openai(p, env) {
  if (!env.OPENAI_API_KEY) throw new Error("OPENAI_API_KEY secret not set");
  const userContent = p.image
    ? [
        { type: "text", text: userBlock(p) },
        { type: "image_url", image_url: { url: p.image } },
      ]
    : userBlock(p);
  const messages = [
    { role: "system", content: p.system },
    ...(p.history || []).map((t) => ({ role: t.role, content: t.text })),
    { role: "user", content: userContent },
  ];
  const r = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${env.OPENAI_API_KEY}` },
    body: JSON.stringify({ model: p.model || "gpt-4o-mini", messages, max_tokens: 1024 }),
  });
  const data = await r.json();
  if (!r.ok) throw new Error(data?.error?.message || `HTTP ${r.status}`);
  return data?.choices?.[0]?.message?.content?.trim() || "";
}

async function anthropic(p, env) {
  if (!env.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY secret not set");
  const messages = [
    ...(p.history || []).map((t) => ({ role: t.role, content: t.text })),
    { role: "user", content: userBlock(p) },
  ];
  const body = { model: p.model || "claude-3-5-haiku-latest", max_tokens: 1024, system: p.system, messages };
  if (p.webSearch) body.tools = [{ type: "web_search_20250305", name: "web_search", max_uses: 3 }];
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" },
    body: JSON.stringify(body),
  });
  const data = await r.json();
  if (!r.ok) throw new Error(data?.error?.message || `HTTP ${r.status}`);
  return (Array.isArray(data?.content) ? data.content : [])
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("\n")
    .trim();
}

async function gemini(p, env) {
  if (!env.GEMINI_API_KEY) throw new Error("GEMINI_API_KEY secret not set");
  const userParts = [{ text: userBlock(p) }];
  if (p.image) {
    const mime = p.image.slice(5, p.image.indexOf(";")) || "image/png";
    userParts.push({ inline_data: { mime_type: mime, data: p.image.slice(p.image.indexOf(",") + 1) } });
  }
  const contents = [
    ...(p.history || []).map((t) => ({ role: t.role === "assistant" ? "model" : "user", parts: [{ text: t.text }] })),
    { role: "user", parts: userParts },
  ];
  const body = { system_instruction: { parts: [{ text: p.system }] }, contents, generationConfig: { maxOutputTokens: 1024 } };
  if (p.webSearch) body.tools = [{ google_search: {} }];
  const model = p.model || "gemini-2.0-flash";
  const r = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${env.GEMINI_API_KEY}`,
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) },
  );
  const data = await r.json();
  if (!r.ok) throw new Error(data?.error?.message || `HTTP ${r.status}`);
  return (data?.candidates?.[0]?.content?.parts || []).map((x) => x.text || "").join("").trim();
}
