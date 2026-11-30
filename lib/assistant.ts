// Offline retrieval "AI" for the DevSecOps course corpus.
// No server, no model download: it ranks the lesson documents (built into
// public/assistant/<locale>.json) against the question with a lightweight
// TF/keyword score, then returns the most relevant sentences plus the source
// lessons. Everything runs in the browser, so it works fully offline.

export interface AssistantDoc {
  url: string;
  title: string;
  course: string;
  module: string;
  keywords: string;
  snippet: string;
  text: string;
}

export interface AssistantSource {
  title: string;
  course: string;
  module: string;
  url: string;
}

export interface AssistantAnswer {
  found: boolean;
  answer: string;
  sources: AssistantSource[];
}

const STOPWORDS = new Set([
  // French
  "le","la","les","un","une","des","de","du","au","aux","et","ou","à","en","dans","par","pour","sur","avec","sans",
  "ce","cet","cette","ces","mon","ma","mes","ton","ta","tes","son","sa","ses","que","qui","quoi","dont","où","est",
  "sont","être","avoir","fait","faire","comment","pourquoi","quel","quelle","quels","quelles","quand","est-ce","ne",
  "pas","plus","moins","c","d","l","j","n","s","t","y","se","il","elle","ils","elles","on","nous","vous","je","tu",
  // English
  "the","a","an","of","to","in","on","for","and","or","is","are","be","was","were","it","this","that","these","those",
  "what","why","how","when","which","who","whom","with","without","as","at","by","from","do","does","can","i","you",
  "my","your","his","her","its","our","their","about","into","me","we",
]);

function deburr(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "");
}

export function tokenize(s: string): string[] {
  return deburr(s.toLowerCase())
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((w) => w.length >= 2 && !STOPWORDS.has(w));
}

/** Score a document for the query tokens (title/keywords weighted above body). */
function scoreDoc(queryTokens: string[], doc: AssistantDoc): number {
  const title = " " + deburr(doc.title.toLowerCase()) + " ";
  const keywords = " " + deburr((doc.keywords + " " + doc.course + " " + doc.module).toLowerCase()) + " ";
  const body = deburr(doc.text.toLowerCase());
  let score = 0;
  for (const tok of new Set(queryTokens)) {
    if (title.includes(" " + tok)) score += 8;
    if (keywords.includes(" " + tok)) score += 4;
    // term frequency in the body, capped so one long doc cannot dominate
    let occ = 0;
    let idx = body.indexOf(tok);
    while (idx !== -1 && occ < 6) {
      occ++;
      idx = body.indexOf(tok, idx + tok.length);
    }
    score += occ;
  }
  return score;
}

/** Pull the sentences from a doc that best match the query. */
function bestSentences(queryTokens: string[], doc: AssistantDoc, max = 3): string {
  const qset = new Set(queryTokens);
  const sentences = doc.text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 30 && s.length <= 320);
  const scored = sentences
    .map((s) => {
      const toks = tokenize(s);
      let overlap = 0;
      for (const t of toks) if (qset.has(t)) overlap++;
      return { s, overlap };
    })
    .filter((x) => x.overlap > 0)
    .sort((a, b) => b.overlap - a.overlap)
    .slice(0, max);
  if (scored.length === 0) return doc.snippet;
  // keep original reading order among the selected sentences
  const chosen = new Set(scored.map((x) => x.s));
  return sentences.filter((s) => chosen.has(s)).join(" ");
}

/** The top-scoring documents for a query (used as grounding context for the online AI). */
export function rankDocs(query: string, docs: AssistantDoc[], topK = 3): AssistantDoc[] {
  const queryTokens = tokenize(query);
  if (queryTokens.length === 0) return [];
  return docs
    .map((doc) => ({ doc, score: scoreDoc(queryTokens, doc) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK)
    .map((r) => r.doc);
}

export function ask(query: string, docs: AssistantDoc[], topK = 3): AssistantAnswer {
  const queryTokens = tokenize(query);
  if (queryTokens.length === 0 || docs.length === 0) {
    return { found: false, answer: "", sources: [] };
  }
  const ranked = docs
    .map((doc) => ({ doc, score: scoreDoc(queryTokens, doc) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);

  // Require a minimum confidence so off-topic questions fall through to the
  // "not in the courses" path instead of returning a weak, misleading match.
  if (ranked.length === 0 || ranked[0].score < 6) {
    return { found: false, answer: "", sources: ranked.map((r) => toSource(r.doc)) };
  }

  const answer = bestSentences(queryTokens, ranked[0].doc);
  return { found: true, answer, sources: ranked.map((r) => toSource(r.doc)) };
}

function toSource(doc: AssistantDoc): AssistantSource {
  return { title: doc.title, course: doc.course, module: doc.module, url: doc.url };
}
