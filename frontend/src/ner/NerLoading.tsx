import { useEffect, useRef, useState } from "react";

const BOOT_MESSAGES = [
  "Loading up browser model…",
  "Warming up soap…",
  "Teaching the duck to spot PII…",
  "Fluffing the feathers…",
  "Almost ready to preen…",
];

export const GENERATE_MESSAGES = [
  "Sending the scrubbed note…",
  "Asking the duck for a patient sheet…",
  "Sorting meds and follow-ups…",
  "Keeping placeholders intact…",
  "Almost ready to read…",
];

const MSG_DWELL_MS = 2400;
const MSG_FADE_MS = 280;

/** Slow crawl for most of the timeline, then zoom. t is 0..1. */
function easeSlowThenZoom(t: number) {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  if (t < 0.58) return (t / 0.58) * 0.32;
  const u = (t - 0.58) / 0.42;
  return 0.32 + 0.68 * Math.pow(u, 2.6);
}

type Props = {
  failed?: boolean;
  welcome?: boolean;
  /** Overrides Welcome./Preen when set. */
  title?: string;
  /** Rotating status lines under the bar. */
  messages?: string[];
  /** True when the wait is over (NER ready / generate returned). */
  modelReady?: boolean;
  /** Fires once the bar has hit 100% and modelReady is true. */
  onComplete?: () => void;
  onLogout?: () => void;
  /** Full-viewport cover (used during Generate). */
  overlay?: boolean;
};

function NerLoading({
  failed,
  welcome,
  title,
  messages = BOOT_MESSAGES,
  modelReady,
  onComplete,
  onLogout,
  overlay,
}: Props) {
  const [progress, setProgress] = useState(0);
  const [msgI, setMsgI] = useState(0);
  const [msgVisible, setMsgVisible] = useState(true);
  const progressRef = useRef(0);
  const finishedRef = useRef(false);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;
  const lines = messages.length > 0 ? messages : BOOT_MESSAGES;

  // Progress bar — independent of copy.
  useEffect(() => {
    if (failed) return;
    finishedRef.current = false;

    const durationMs = 11000;
    const finishMs = 480;
    const start = performance.now();
    let finishFrom: number | null = null;
    let finishStart = 0;
    let raf = 0;

    const tick = (now: number) => {
      let p: number;

      if (modelReady && finishFrom == null) {
        finishFrom = progressRef.current;
        finishStart = now;
      }

      if (finishFrom != null) {
        const u = Math.min(1, (now - finishStart) / finishMs);
        p = finishFrom + (1 - finishFrom) * (1 - Math.pow(1 - u, 3));
      } else {
        const t = Math.min(1, (now - start) / durationMs);
        p = Math.min(0.92, easeSlowThenZoom(t));
      }

      progressRef.current = p;
      setProgress(p);

      if (p >= 0.999 && modelReady && !finishedRef.current) {
        finishedRef.current = true;
        setProgress(1);
        onCompleteRef.current?.();
        return;
      }

      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [failed, modelReady]);

  // Status lines — steady dwell + soft fade; hold the last line once reached.
  useEffect(() => {
    if (failed || lines.length <= 1) return;

    let cancelled = false;
    let fadeTimer = 0;
    let dwellTimer = 0;

    const scheduleNext = (from: number) => {
      if (from >= lines.length - 1) return; // hold final line
      dwellTimer = window.setTimeout(() => {
        if (cancelled) return;
        setMsgVisible(false);
        fadeTimer = window.setTimeout(() => {
          if (cancelled) return;
          setMsgI(from + 1);
          setMsgVisible(true);
          scheduleNext(from + 1);
        }, MSG_FADE_MS);
      }, MSG_DWELL_MS);
    };

    setMsgI(0);
    setMsgVisible(true);
    scheduleNext(0);

    return () => {
      cancelled = true;
      window.clearTimeout(dwellTimer);
      window.clearTimeout(fadeTimer);
    };
  }, [failed, lines]);

  const heading = title ?? (welcome ? "Welcome." : "Preen");

  return (
    <div className={overlay ? "ner-load-overlay" : undefined}>
      <div className="ner-load">
        <img
          className="logo ner-load-duck"
          src="/preen-logo.png"
          alt=""
          width={419}
          height={281}
        />
        <h1 className="brand">{heading}</h1>
        {failed ? (
          <>
            <p className="ner-load-msg">
              This browser can’t run the on-device scrubber.
            </p>
            {onLogout && (
              <button type="button" className="btn btn-ghost" onClick={onLogout}>
                Log out
              </button>
            )}
          </>
        ) : (
          <>
            <div
              className="ner-load-track"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(progress * 100)}
            >
              <span
                className="ner-load-fill"
                style={{ width: `${progress * 100}%` }}
              />
            </div>
            <p
              className={
                msgVisible ? "ner-load-msg" : "ner-load-msg ner-load-msg-out"
              }
              role="status"
            >
              {lines[msgI]}
            </p>
          </>
        )}
      </div>
    </div>
  );
}

export default NerLoading;
