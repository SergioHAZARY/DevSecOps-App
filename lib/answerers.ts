// Deterministic "exact answer" helpers for the offline assistant.
// Some questions have a single correct, computable answer (number-base
// conversions above all). Answering them directly — before showing the
// related lessons — is far more useful than quoting a lesson intro, and it
// works with no network and no model.

import type { Locale } from "@/lib/types";

export interface ComputedAnswer {
  answer: string; // the direct, exact answer (Markdown-free plain text)
  steps?: string; // optional short explanation of how it was obtained
}

const T = {
  binToDec: { fr: "en décimal", en: "in decimal" },
  decToBin: { fr: "en binaire", en: "in binary" },
  hexToDec: { fr: "en décimal", en: "in decimal" },
  decToHex: { fr: "en hexadécimal", en: "in hexadecimal" },
  weights: { fr: "Somme des poids des bits à 1", en: "Sum of the weights of the 1 bits" },
};

function label(locale: Locale, k: keyof typeof T): string {
  return T[k][locale];
}

/** Detect a computable question and return its exact answer, or null. */
export function computeAnswer(query: string, locale: Locale): ComputedAnswer | null {
  const q = query.toLowerCase();

  const wantsBinary = /\bbinaire?\b|\bbinary\b/.test(q);
  const wantsDecimal = /\bd[ée]cimal\b|\bdecimal\b|\bbase\s*10\b/.test(q);
  const wantsHex = /\bhexad[ée]cimal\b|\bhexadecimal\b|\bhex\b|\bbase\s*16\b/.test(q);

  // --- binary -> decimal : only when decimal is the explicit target (never for a
  // hex/binary target, which would return a confidently wrong answer)
  const bin = q.match(/\b[01]{3,32}\b/);
  if (bin && wantsDecimal && !wantsHex) {
    const bits = bin[0];
    const dec = parseInt(bits, 2);
    const terms = bits
      .split("")
      .map((b, i) => (b === "1" ? 2 ** (bits.length - 1 - i) : 0))
      .filter((n) => n > 0);
    return {
      answer: `${bits}₂ = ${dec} ${label(locale, "binToDec")} (${dec}₁₀)`,
      steps: `${label(locale, "weights")} : ${terms.join(" + ")} = ${dec}`,
    };
  }

  // --- hex -> decimal
  const hex = q.match(/\b(?:0x)?([0-9a-f]{2,8})\b/);
  if (wantsHex && wantsDecimal && hex && /[a-f]/.test(hex[1])) {
    const dec = parseInt(hex[1], 16);
    return { answer: `0x${hex[1].toUpperCase()} = ${dec} ${label(locale, "hexToDec")}` };
  }

  // --- decimal -> binary / hex : a plain number 0..4294967295 with an explicit target
  const num = q.match(/\b(\d{1,10})\b/);
  if (num) {
    const n = Number(num[1]);
    if (Number.isFinite(n) && n <= 4294967295) {
      if (wantsBinary && !bin) {
        return { answer: `${n} = ${n.toString(2)}₂ ${label(locale, "decToBin")}` };
      }
      if (wantsHex && !/[a-f]/.test(hex?.[1] ?? "")) {
        return { answer: `${n} = 0x${n.toString(16).toUpperCase()} ${label(locale, "decToHex")}` };
      }
    }
  }

  return null;
}
