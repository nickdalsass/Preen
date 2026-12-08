import { useEffect, useRef, useState } from "react";

const MESSAGES = [
  "Loading up browser model…",
  "Warming the soap…",
  "Teaching the duck to spot PII…",
  "Fluffing the feathers…",
  "Downloading scrubber brains…",
  "Almost ready to preen…",
];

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
  /** True when the NER worker is ready. */
  modelReady?: boolean;
  /** Fires once the bar has hit 100% and the model is ready. */
  onComplete?: () => void;
  onLogout?: () => void;
};

function NerLoading({
  failed,
  welcome,
  modelReady,
  onComplete,
  onLogout,
}: Props) {
  const [progress, setProgress] = useState(0);
  const [msgI, setMsgI] = useState(0);
  const progressRef = useRef(0);
  const finishedRef = useRef(false);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  useEffect(() => {
    if (failed) return;
    finishedRef.current = false;

    const durationMs = 11000;
    const finishMs = 480;
    const start = performance.now();
    let lastSwap = start;
    let finishFrom: number | null = null;
    let finishStart = 0;
    let raf = 0;

    const tick = (now: number) => {
      let p: number;

      if (modelReady && finishFrom == null) {
        // Model landed — race whatever's left to 100%.
        finishFrom = progressRef.current;
        finishStart = now;
      }

      if (finishFrom != null) {
        const u = Math.min(1, (now - finishStart) / finishMs);
        p = finishFrom + (1 - finishFrom) * (1 - Math.pow(1 - u, 3));
      } else {
        const t = Math.min(1, (now - start) / durationMs);
        // Cap below full until the model is actually ready.
        p = Math.min(0.92, easeSlowThenZoom(t));
      }

      progressRef.current = p;
      setProgress(p);

      const interval = 1100 - p * 980;
      if (now - lastSwap >= interval) {
        lastSwap = now;
        setMsgI((n) => (n + 1) % MESSAGES.length);
      }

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

  return (
    <div className="ner-load">
      <img
        className="logo ner-load-duck"
        src="/preen-logo.png"
        alt=""
        width={419}
        height={281}
      />
      <h1 className="brand">{welcome ? "Welcome." : "Preen"}</h1>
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
          <p className="ner-load-msg" role="status">
            {MESSAGES[msgI]}
          </p>
        </>
      )}
    </div>
  );
}

export default NerLoading;
