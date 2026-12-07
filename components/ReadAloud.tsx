"use client";

import * as React from "react";
import { Pause, Play, Square, Volume2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Locale } from "@/lib/types";
import { cn } from "@/lib/utils";

export interface ReadAloudStrings {
  listen: string;
  listenLesson: string;
  pause: string;
  resume: string;
  stop: string;
  listening: string;
  speed: string;
  notSupported: string;
  voiceHint: string;
}

type Status = "idle" | "playing" | "paused";

/**
 * Offline text-to-speech for a lesson. Reads the headings, paragraphs, list
 * items and callouts of the surrounding <article> (code blocks are skipped),
 * one block at a time, highlighting the block being spoken. It uses the Web
 * Speech API, which relies on the device's own voices, so it works with no
 * network — important for offline study. A male voice is preferred.
 */
export function ReadAloud({ locale, t, className }: { locale: Locale; t: ReadAloudStrings; className?: string }) {
  const [supported, setSupported] = React.useState(true);
  const [status, setStatus] = React.useState<Status>("idle");
  const [rate, setRate] = React.useState(1);
  const voiceRef = React.useRef<SpeechSynthesisVoice | null>(null);
  const blocksRef = React.useRef<HTMLElement[]>([]);
  const indexRef = React.useRef(0);
  const highlightedRef = React.useRef<HTMLElement | null>(null);
  const rateRef = React.useRef(1);
  const speakFromRef = React.useRef<(i: number) => void>(() => {});

  React.useEffect(() => {
    rateRef.current = rate;
  }, [rate]);

  // Detect support and pick a male voice for the current locale (voices load async).
  React.useEffect(() => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      setSupported(false);
      return;
    }
    const maleHint =
      locale === "fr"
        ? /paul|thomas|guillaume|nicolas|henri|mathieu|rémy|remy|homme|\bmale\b|man/i
        : /david|mark|george|james|guy|ryan|daniel|alex|\bmale\b|man/i;
    const pick = () => {
      const voices = window.speechSynthesis.getVoices();
      const forLocale = voices.filter((v) => v.lang.toLowerCase().startsWith(locale));
      voiceRef.current = forLocale.find((v) => maleHint.test(v.name)) ?? forLocale[0] ?? voices[0] ?? null;
    };
    pick();
    window.speechSynthesis.addEventListener("voiceschanged", pick);
    return () => window.speechSynthesis.removeEventListener("voiceschanged", pick);
  }, [locale]);

  const clearHighlight = React.useCallback(() => {
    highlightedRef.current?.classList.remove("read-aloud-active");
    highlightedRef.current = null;
  }, []);

  const stop = React.useCallback(() => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
    clearHighlight();
    indexRef.current = 0;
    setStatus("idle");
  }, [clearHighlight]);

  // Cancel speech if the user leaves the page.
  React.useEffect(() => () => stop(), [stop]);

  const collectBlocks = React.useCallback((): HTMLElement[] => {
    const root = document.querySelector("#main article") ?? document.querySelector("#main");
    if (!root) return [];
    const selector = "h1, h2, h3, h4, p, li, blockquote";
    const seen = new Set<HTMLElement>();
    return Array.from(root.querySelectorAll<HTMLElement>(selector)).filter((el) => {
      if (el.closest("figure[data-code-block]") || el.closest("[data-no-speech]")) return false;
      // skip a block whose text is already covered by an ancestor we kept (nested lists)
      for (const kept of seen) if (kept.contains(el)) return false;
      if ((el.textContent ?? "").trim().length < 2) return false;
      seen.add(el);
      return true;
    });
  }, []);

  const speakFrom = React.useCallback(
    (i: number) => {
      const synth = window.speechSynthesis;
      const blocks = blocksRef.current;
      if (i >= blocks.length) {
        stop();
        return;
      }
      indexRef.current = i;
      const el = blocks[i];
      clearHighlight();
      el.classList.add("read-aloud-active");
      highlightedRef.current = el;
      const reduce =
        typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      el.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });

      const u = new SpeechSynthesisUtterance((el.textContent ?? "").replace(/\s+/g, " ").trim());
      if (voiceRef.current) u.voice = voiceRef.current;
      u.lang = voiceRef.current?.lang ?? (locale === "fr" ? "fr-FR" : "en-US");
      u.rate = rateRef.current;
      u.onend = () => {
        // onend also fires on cancel; guard with current status via the ref chain.
        // Call through a ref so this useCallback doesn't reference itself (TDZ).
        if (highlightedRef.current === el) speakFromRef.current(i + 1);
      };
      synth.speak(u);
    },
    [clearHighlight, locale, stop],
  );
  React.useEffect(() => {
    speakFromRef.current = speakFrom;
  }, [speakFrom]);

  const start = () => {
    if (!supported) return;
    blocksRef.current = collectBlocks();
    if (blocksRef.current.length === 0) return;
    window.speechSynthesis.cancel();
    setStatus("playing");
    speakFrom(0);
  };

  const pause = () => {
    window.speechSynthesis.pause();
    setStatus("paused");
  };
  const resume = () => {
    window.speechSynthesis.resume();
    setStatus("playing");
  };

  if (!supported) {
    return <p className={cn("text-xs text-muted-foreground", className)}>{t.notSupported}</p>;
  }

  return (
    <div
      data-no-speech
      className={cn(
        "flex flex-wrap items-center gap-2 rounded-lg border bg-card p-2.5",
        status !== "idle" && "border-primary/40 bg-primary/5",
        className,
      )}
    >
      {status === "idle" ? (
        <Button type="button" size="sm" onClick={start} className="h-10 gap-2 sm:h-9">
          <Volume2 className="size-4" aria-hidden="true" />
          {t.listenLesson}
        </Button>
      ) : (
        <>
          {status === "playing" ? (
            <Button type="button" size="sm" variant="secondary" onClick={pause} className="h-10 gap-2 sm:h-9">
              <Pause className="size-4" aria-hidden="true" />
              {t.pause}
            </Button>
          ) : (
            <Button type="button" size="sm" onClick={resume} className="h-10 gap-2 sm:h-9">
              <Play className="size-4" aria-hidden="true" />
              {t.resume}
            </Button>
          )}
          <Button type="button" size="sm" variant="outline" onClick={stop} className="h-10 gap-2 sm:h-9">
            <Square className="size-4" aria-hidden="true" />
            {t.stop}
          </Button>
          <span className="text-xs font-medium text-primary" aria-live="polite">
            {t.listening}
          </span>
        </>
      )}

      <label className="ml-auto flex items-center gap-1.5 text-xs text-muted-foreground">
        {t.speed}
        <select
          value={rate}
          onChange={(e) => setRate(Number(e.target.value))}
          className="h-9 rounded-md border bg-background px-1.5 text-foreground"
          aria-label={t.speed}
        >
          <option value={0.8}>0.8×</option>
          <option value={1}>1×</option>
          <option value={1.25}>1.25×</option>
          <option value={1.5}>1.5×</option>
        </select>
      </label>
      {status === "idle" && <span className="w-full text-xs text-muted-foreground sm:w-auto">{t.voiceHint}</span>}
    </div>
  );
}
