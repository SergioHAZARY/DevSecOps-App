// Copy vendored browser assets into public/ so they are served by the static
// site and precached by the service worker (offline). Currently: the pdf.js
// worker used for client-side PDF text extraction in the assistant.
import { copyFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname } from "node:path";

const copies = [["node_modules/pdfjs-dist/build/pdf.worker.min.mjs", "public/pdf.worker.min.mjs"]];

for (const [src, dest] of copies) {
  if (!existsSync(src)) {
    console.warn(`  skip  ${src} (not found)`);
    continue;
  }
  mkdirSync(dirname(dest), { recursive: true });
  copyFileSync(src, dest);
  console.log(`✔ vendored ${dest}`);
}
