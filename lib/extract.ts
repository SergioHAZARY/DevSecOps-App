// Client-side extraction of attached files for the assistant.
// Everything runs IN THE BROWSER, so document text extraction works offline
// (pdf.js and fflate are bundled and precached). Images are kept as a data URL
// for online vision models — understanding an image needs a model, so it is
// only analysed when online.

import { unzipSync, strFromU8 } from "fflate";
import { asset } from "@/lib/site";

export interface Attachment {
  name: string;
  kind: "text" | "image";
  text?: string; // extracted text (documents)
  imageDataUrl?: string; // for images (online vision only)
}

const MAX_TEXT = 12000; // cap the extracted text sent as context

// Binary formats we cannot read as text and do not specially parse.
const UNREADABLE = /\.(zip|rar|7z|tar|gz|exe|dll|bin|mp3|mp4|mov|avi|mkv|wav|ttf|otf|woff2?|iso|dmg|apk)$/i;

export function isSupported(file: File): boolean {
  if (file.type.startsWith("image/")) return true;
  // Everything else that isn't an opaque binary is read as text (code/config
  // files included): .py .js .ts .java .c .cpp .go .rs .php .rb .sh .sql .yml …
  return !UNREADABLE.test(file.name);
}

export async function extractFile(file: File): Promise<Attachment> {
  const name = file.name;
  const lower = name.toLowerCase();

  if (file.type.startsWith("image/") || /\.(png|jpe?g|gif|webp|bmp)$/i.test(lower)) {
    return { name, kind: "image", imageDataUrl: await readDataUrl(file) };
  }

  let text = "";
  if (lower.endsWith(".pdf") || file.type === "application/pdf") {
    text = await extractPdf(file);
  } else if (lower.endsWith(".docx")) {
    text = extractOffice(await file.arrayBuffer(), "docx");
  } else if (lower.endsWith(".xlsx")) {
    text = extractOffice(await file.arrayBuffer(), "xlsx");
  } else if (lower.endsWith(".pptx")) {
    text = extractOffice(await file.arrayBuffer(), "pptx");
  } else {
    text = await file.text(); // txt, md, csv, json, yaml, html, xml…
  }

  return { name, kind: "text", text: text.replace(/\s+\n/g, "\n").trim().slice(0, MAX_TEXT) };
}

function readDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = reject;
    r.readAsDataURL(file);
  });
}

async function extractPdf(file: File): Promise<string> {
  const pdfjs = await import("pdfjs-dist");
  // The worker is vendored into /public (precached) so this works offline.
  pdfjs.GlobalWorkerOptions.workerSrc = asset("/pdf.worker.min.mjs");
  const data = new Uint8Array(await file.arrayBuffer());
  const doc = await pdfjs.getDocument({ data }).promise;
  const pages = Math.min(doc.numPages, 50);
  const parts: string[] = [];
  for (let i = 1; i <= pages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    parts.push(
      content.items
        .map((it) => (typeof (it as { str?: string }).str === "string" ? (it as { str: string }).str : ""))
        .join(" "),
    );
  }
  return parts.join("\n");
}

/** Extract visible text from an Office Open XML file (docx/xlsx/pptx) via unzip. */
function extractOffice(buf: ArrayBuffer, kind: "docx" | "xlsx" | "pptx"): string {
  const files = unzipSync(new Uint8Array(buf));
  const read = (p: string) => (files[p] ? strFromU8(files[p]) : "");

  if (kind === "docx") return tagText(read("word/document.xml"), "w:t");

  if (kind === "pptx") {
    return Object.keys(files)
      .filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))
      .sort()
      .map((n) => tagText(strFromU8(files[n]), "a:t"))
      .join("\n");
  }

  // xlsx: shared strings + any inline cell text across sheets
  const shared = tagText(read("xl/sharedStrings.xml"), "t");
  const sheets = Object.keys(files)
    .filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n))
    .sort()
    .map((n) => tagText(strFromU8(files[n]), "t"))
    .join(" ");
  return (shared + " " + sheets).trim();
}

function tagText(xml: string, tag: string): string {
  // Anchor the tag end so e.g. <w:t> does not also match sibling <w:tab/>/<w:tbl>.
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([^<]*)</${tag}>`, "g");
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) out.push(decodeXml(m[1]));
  return out.join(" ").replace(/\s+/g, " ").trim();
}

function decodeXml(s: string): string {
  // Decode &amp; LAST so an escaped entity like &amp;lt; does not double-decode.
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}
