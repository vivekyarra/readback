import { useCallback, useEffect, useRef, useState } from "react";

type ListenButtonProps = {
  text: string;
  /** BCP 47 tag from shared/languages, e.g. "es-ES". */
  speech: string;
  listenLabel: string;
  stopLabel: string;
};

function primarySubtag(tag: string): string {
  return tag.split(/[-_]/)[0]?.toLowerCase() ?? "";
}

function findVoice(voices: readonly SpeechSynthesisVoice[], speech: string): SpeechSynthesisVoice | null {
  const wanted = primarySubtag(speech);
  if (!wanted) return null;
  return (
    voices.find((voice) => primarySubtag(voice.lang) === wanted) ??
    voices.find((voice) => voice.lang.toLowerCase().startsWith(speech.toLowerCase())) ??
    null
  );
}

/**
 * Browser speech synthesis. The button is only rendered when the device has a
 * voice for this language, so it never promises audio the browser cannot make.
 */
export function ListenButton({ text, speech, listenLabel, stopLabel }: ListenButtonProps) {
  const [voice, setVoice] = useState<SpeechSynthesisVoice | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const utterance = useRef<SpeechSynthesisUtterance | null>(null);

  useEffect(() => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    let alive = true;

    const update = () => {
      if (!alive) return;
      const voices = window.speechSynthesis.getVoices();
      setVoice(findVoice(voices, speech));
    };

    update();
    window.speechSynthesis.addEventListener("voiceschanged", update);
    // Some browsers populate the voice list only after the first tick.
    const timer = window.setTimeout(update, 700);
    return () => {
      alive = false;
      window.clearTimeout(timer);
      window.speechSynthesis.removeEventListener("voiceschanged", update);
      window.speechSynthesis.cancel();
    };
  }, [speech]);

  // A new point or question means the old utterance is no longer relevant.
  useEffect(() => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    return () => {
      window.speechSynthesis.cancel();
    };
  }, [text]);

  const toggle = useCallback(() => {
    if (!voice || typeof window === "undefined") return;
    if (speaking) {
      window.speechSynthesis.cancel();
      setSpeaking(false);
      return;
    }
    const next = new SpeechSynthesisUtterance(text);
    next.lang = speech;
    next.voice = voice;
    next.rate = 0.92;
    next.onend = () => setSpeaking(false);
    next.onerror = () => setSpeaking(false);
    utterance.current = next;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(next);
    setSpeaking(true);
  }, [speaking, speech, text, voice]);

  if (!voice) return null;

  return (
    <button
      type="button"
      className={`wp-listen${speaking ? " is-speaking" : ""}`}
      onClick={toggle}
      aria-pressed={speaking}
    >
      <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden focusable="false">
        <path
          d="M4 8h2.4L10 4.8v10.4L6.4 12H4z"
          fill="none"
          stroke="currentColor"
          strokeLinejoin="round"
          strokeWidth="1.5"
        />
        <path
          d="M13 7.2a4 4 0 0 1 0 5.6M15.4 4.9a7.4 7.4 0 0 1 0 10.2"
          fill="none"
          stroke="currentColor"
          strokeLinecap="round"
          strokeWidth="1.5"
        />
      </svg>
      {speaking ? stopLabel : listenLabel}
    </button>
  );
}
