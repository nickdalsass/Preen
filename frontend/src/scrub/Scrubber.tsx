import { useEffect, useRef, useState } from "react";
import type { ChangeEvent, DragEvent, MouseEvent as ReactMouseEvent } from "react";
import {
  Check,
  Download,
  Eraser,
  FileText,
  FileUp,
  Pencil,
  Save,
  Sparkles,
  Trash2,
  Undo2,
} from "lucide-react";
import NerLoading, { GENERATE_MESSAGES } from "../ner/NerLoading";
import { analyzeNer, getNerStatus, subscribeNer, type NerStatus } from "../ner/ner";
import { loadNextSample } from "./fixture";
import { downloadPatientSheetPdf } from "./PatientSheetPdf";
import {
  REDACT_LABELS,
  clearScrubState,
  loadScrubState,
  redactSpan,
  rehydrate,
  relabelToken,
  restoreToken,
  saveScrubState,
  scrubTextWithNer,
  type ScrubState,
} from "./scrub";

type ReviewPopover =
  | { kind: "restore"; token: string; top: number; left: number }
  | { kind: "redact"; start: number; end: number; top: number; left: number };

type SavedResult = {
  id: number;
  title: string;
  content: string;
  created_at: string;
};

function selectionOffsets(
  root: HTMLElement,
  range: Range,
): { start: number; end: number } | null {
  try {
    const pre = document.createRange();
    pre.selectNodeContents(root);
    pre.setEnd(range.startContainer, range.startOffset);
    const start = pre.toString().length;
    const end = start + range.toString().length;
    if (end <= start) return null;
    return { start, end };
  } catch {
    return null;
  }
}

const SOAP_SWIPE_MS = 1250;
const SCROLL_MS = 900;

function smoothScrollTo(el: HTMLElement, durationMs: number) {
  const startY = window.scrollY;
  const targetY = el.getBoundingClientRect().top + window.scrollY - 16;
  const dist = targetY - startY;
  if (Math.abs(dist) < 2) return;
  const t0 = performance.now();
  const ease = (t: number) =>
    t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

  return new Promise<void>((resolve) => {
    const tick = (now: number) => {
      const u = Math.min(1, (now - t0) / durationMs);
      window.scrollTo(0, startY + dist * ease(u));
      if (u < 1) requestAnimationFrame(tick);
      else resolve();
    };
    requestAnimationFrame(tick);
  });
}

const SOAP_BUBBLES = [
  { size: 14, top: "8%", left: "12%", delay: 0, dur: 1.1 },
  { size: 22, top: "18%", left: "78%", delay: 0.08, dur: 1.25 },
  { size: 10, top: "28%", left: "42%", delay: 0.15, dur: 0.95 },
  { size: 28, top: "6%", left: "55%", delay: 0.05, dur: 1.35 },
  { size: 16, top: "48%", left: "8%", delay: 0.22, dur: 1.15 },
  { size: 20, top: "62%", left: "88%", delay: 0.12, dur: 1.2 },
  { size: 12, top: "72%", left: "30%", delay: 0.28, dur: 1.05 },
  { size: 24, top: "38%", left: "65%", delay: 0.18, dur: 1.3 },
  { size: 18, top: "82%", left: "58%", delay: 0.1, dur: 1.15 },
  { size: 11, top: "14%", left: "28%", delay: 0.25, dur: 1.0 },
  { size: 26, top: "55%", left: "48%", delay: 0.06, dur: 1.28 },
  { size: 15, top: "88%", left: "15%", delay: 0.2, dur: 1.1 },
  { size: 19, top: "33%", left: "90%", delay: 0.14, dur: 1.18 },
  { size: 13, top: "68%", left: "72%", delay: 0.3, dur: 1.02 },
  { size: 21, top: "44%", left: "22%", delay: 0.16, dur: 1.22 },
  { size: 9, top: "92%", left: "40%", delay: 0.24, dur: 0.9 },
  { size: 17, top: "22%", left: "5%", delay: 0.11, dur: 1.12 },
  { size: 23, top: "76%", left: "82%", delay: 0.19, dur: 1.26 },
];

const TYPE_LABELS: Record<string, string> = {
  EMAIL: "Email address",
  PHONE: "Phone number",
  SSN: "Social Security number",
  MRN: "Medical record number",
  INS: "Insurance ID",
  DATE: "Date",
  ADDR: "Street address",
  NAME: "Patient name",
  OTHER: "Other",
};

function friendlyLabel(token: string) {
  const m = /^\[([A-Z]+)_(\d+)\]$/.exec(token);
  if (!m) return token;
  const name =
    TYPE_LABELS[m[1]] ??
    m[1]
      .toLowerCase()
      .replace(/_/g, " ")
      .replace(/\b\w/g, (c) => c.toUpperCase());
  return Number(m[2]) > 1 ? `${name} (${m[2]})` : name;
}

function Scrubber() {
  const saved = loadScrubState();
  const [raw, setRaw] = useState(saved?.raw ?? "");
  const [result, setResult] = useState<ScrubState | null>(
    saved?.scrubbed ? saved : null,
  );
  const [nerStatus, setNerStatus] = useState<NerStatus>(getNerStatus);
  const [busy, setBusy] = useState(false);
  const [soaping, setSoaping] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [genReady, setGenReady] = useState(false);
  const [genOverlay, setGenOverlay] = useState(false);
  const [sheet, setSheet] = useState<string | null>(null);
  const [genError, setGenError] = useState<string | null>(null);
  const [savingPdf, setSavingPdf] = useState(false);
  const [savingResult, setSavingResult] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [savedResults, setSavedResults] = useState<SavedResult[]>([]);
  const [selectedSaved, setSelectedSaved] = useState<SavedResult | null>(null);
  const [downloadingSavedId, setDownloadingSavedId] = useState<number | null>(
    null,
  );
  const [popover, setPopover] = useState<ReviewPopover | null>(null);
  const [pinnedMark, setPinnedMark] = useState<string | null>(null);
  const [reviewUndo, setReviewUndo] = useState<ScrubState | null>(null);
  const reviewRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    return subscribeNer((s) => setNerStatus(s));
  }, []);

  useEffect(() => {
    fetch("/api/results", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : []))
      .then((rows: SavedResult[]) => setSavedResults(rows))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!popover && !pinnedMark) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPopover(null);
        setPinnedMark(null);
      }
    };
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (popoverRef.current?.contains(t)) return;
      if (
        t instanceof Element &&
        t.closest(".scrub-mark-wrap")
      ) {
        return;
      }
      setPopover(null);
      setPinnedMark(null);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDown);
    };
  }, [popover, pinnedMark]);

  useEffect(() => {
    if (!reviewUndo) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      if (e.key !== "z" && e.key !== "Z") return;
      const el = e.target;
      if (
        el instanceof HTMLElement &&
        el.closest("textarea, input, [contenteditable='true']")
      ) {
        return;
      }
      e.preventDefault();
      setResult(reviewUndo);
      saveScrubState(reviewUndo);
      setSheet(null);
      setGenError(null);
      setGenOverlay(false);
      setGenReady(false);
      setGenerating(false);
      setReviewUndo(null);
      setPopover(null);
      setPinnedMark(null);
      window.getSelection()?.removeAllRanges();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [reviewUndo]);

  function clearGenerated() {
    setSheet(null);
    setSavedMsg(null);
    setGenError(null);
    setGenOverlay(false);
    setGenReady(false);
    setGenerating(false);
  }

  function persistDraft(text: string, next: ScrubState | null) {
    setRaw(text);
    setResult(next);
    setMapOpen(false);
    setPopover(null);
    setPinnedMark(null);
    setReviewUndo(null);
    clearGenerated();
    if (!text && !next) {
      clearScrubState();
      return;
    }
    saveScrubState(next ?? { raw: text, scrubbed: "", map: {} });
  }

  function applyReviewEdit(next: ScrubState) {
    if (!result) return;
    if (
      next.scrubbed === result.scrubbed &&
      JSON.stringify(next.map) === JSON.stringify(result.map)
    ) {
      setPopover(null);
      setPinnedMark(null);
      window.getSelection()?.removeAllRanges();
      return;
    }
    setReviewUndo(result);
    setResult(next);
    clearGenerated();
    saveScrubState(next);
    setPopover(null);
    setPinnedMark(null);
    window.getSelection()?.removeAllRanges();
  }

  function undoReviewEdit() {
    if (!reviewUndo) return;
    setResult(reviewUndo);
    saveScrubState(reviewUndo);
    clearGenerated();
    setReviewUndo(null);
    setPopover(null);
    setPinnedMark(null);
    window.getSelection()?.removeAllRanges();
  }

  function pinMark(token: string) {
    setPopover(null);
    setPinnedMark(token);
  }

  function openRestore(
    token: string,
    e: ReactMouseEvent<HTMLButtonElement>,
  ) {
    e.preventDefault();
    e.stopPropagation();
    setPinnedMark(token);
    const r = e.currentTarget.getBoundingClientRect();
    setPopover({
      kind: "restore",
      token,
      top: r.bottom + 6,
      left: r.left + r.width / 2,
    });
  }

  function onReviewMouseUp() {
    const root = reviewRef.current;
    if (!root || !result?.scrubbed) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    if (!root.contains(range.commonAncestorContainer)) return;
    if (
      range.commonAncestorContainer instanceof Element &&
      range.commonAncestorContainer.closest(".scrub-mark-edit")
    ) {
      return;
    }
    const offsets = selectionOffsets(root, range);
    if (!offsets) return;
    const picked = result.scrubbed.slice(offsets.start, offsets.end);
    if (!picked.trim()) return;
    if (/^\[[A-Z]+_\d+\]$/.test(picked.trim())) return;
    if (/\[[A-Z]+_\d+\]/.test(picked)) return;
    const rect = range.getBoundingClientRect();
    setPopover({
      kind: "redact",
      start: offsets.start,
      end: offsets.end,
      top: rect.bottom + 6,
      left: rect.left + rect.width / 2,
    });
  }

  function renderScrubbed(text: string) {
    return text.split(/(\[[A-Z]+_\d+\])/g).map((part, i) =>
      /^\[[A-Z]+_\d+\]$/.test(part) ? (
        <span
          key={i}
          className={
            pinnedMark === part
              ? "scrub-mark-wrap is-pinned"
              : "scrub-mark-wrap"
          }
        >
          <mark
            className="scrub-mark"
            role="button"
            tabIndex={0}
            aria-label={`Select ${friendlyLabel(part)}`}
            aria-pressed={pinnedMark === part}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              pinMark(part);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                pinMark(part);
              }
            }}
          >
            <span className="scrub-mark-text">{part}</span>
          </mark>
          <button
            type="button"
            className="scrub-mark-edit"
            aria-label={`Edit ${friendlyLabel(part)}`}
            title="Edit placeholder"
            tabIndex={pinnedMark === part ? 0 : -1}
            onClick={(e) => openRestore(part, e)}
          >
            <Pencil size={12} strokeWidth={2.25} aria-hidden />
          </button>
        </span>
      ) : (
        <span key={i}>{part}</span>
      ),
    );
  }

  async function applyScrub(text: string) {
    if (nerStatus !== "ready" || busy) return;
    setBusy(true);
    setSoaping(true);
    const reduceMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    const swipe = reduceMotion
      ? Promise.resolve()
      : new Promise<void>((r) => setTimeout(r, SOAP_SWIPE_MS));
    try {
      const work = (async () => {
        const hits = await analyzeNer(text);
        persistDraft(text, scrubTextWithNer(text, hits));
      })();
      await Promise.all([work, swipe]);
      setSoaping(false);
      const review = document.getElementById("scrub-review");
      if (review) {
        if (reduceMotion) {
          review.scrollIntoView({ behavior: "auto", block: "start" });
        } else {
          await new Promise<void>((r) => requestAnimationFrame(() => r()));
          await smoothScrollTo(review, SCROLL_MS);
        }
      }
    } catch (err) {
      console.error(err);
      setSoaping(false);
    } finally {
      setBusy(false);
    }
  }

  function onFile(file: File) {
    file.text().then((t) => persistDraft(t, null));
  }

  function onPick(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (f) onFile(f);
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    const f = e.dataTransfer.files?.[0];
    if (f) onFile(f);
  }

  function clearAll() {
    persistDraft("", null);
  }

  async function applyGenerate() {
    if (!result?.scrubbed || generating || busy || genOverlay) return;
    setGenerating(true);
    setGenOverlay(true);
    setGenReady(false);
    setGenError(null);
    try {
      const res = await fetch("/api/generate", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scrubbed: result.scrubbed }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        generated?: string;
        detail?: string;
      };
      if (!res.ok) {
        throw new Error(
          typeof data.detail === "string" ? data.detail : "Generate failed",
        );
      }
      if (!data.generated) throw new Error("Generate failed");
      setSheet(rehydrate(data.generated, result.map));
      setSavedMsg(null);
      setGenReady(true);
    } catch (err) {
      console.error(err);
      setGenError(err instanceof Error ? err.message : "Generate failed");
      setSheet(null);
      setGenOverlay(false);
      setGenReady(false);
      setGenerating(false);
    }
  }

  async function finishGenerate() {
    setGenOverlay(false);
    setGenReady(false);
    setGenerating(false);
    const el = document.getElementById("scrub-sheet");
    if (!el) return;
    const reduceMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    if (reduceMotion) el.scrollIntoView({ behavior: "auto", block: "start" });
    else await smoothScrollTo(el, SCROLL_MS);
  }

  async function saveSheet() {
    if (!sheet || savingPdf) return;
    setSavingPdf(true);
    try {
      await downloadPatientSheetPdf(sheet);
    } catch (err) {
      console.error(err);
      setGenError(err instanceof Error ? err.message : "PDF save failed");
    } finally {
      setSavingPdf(false);
    }
  }

  async function saveToAccount() {
    if (!sheet || savingResult) return;
    setSavingResult(true);
    setSavedMsg(null);
    setGenError(null);
    const title = `Patient sheet — ${new Date().toLocaleString([], {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    })}`;
    try {
      const res = await fetch("/api/results", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, content: sheet }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          detail?: string;
        } | null;
        throw new Error(body?.detail || "Could not save sheet");
      }
      const created = (await res.json()) as SavedResult;
      setSavedResults((prev) => [created, ...prev]);
      setSavedMsg("Saved to account.");
    } catch (err) {
      console.error(err);
      setGenError(err instanceof Error ? err.message : "Could not save sheet");
    } finally {
      setSavingResult(false);
    }
  }

  async function deleteSaved(id: number) {
    const res = await fetch(`/api/results/${id}`, {
      method: "DELETE",
      credentials: "include",
    });
    if (!res.ok) return;
    setSavedResults((prev) => prev.filter((r) => r.id !== id));
    setSelectedSaved((prev) => (prev?.id === id ? null : prev));
  }

  async function downloadSaved(item: SavedResult) {
    if (downloadingSavedId !== null) return;
    setDownloadingSavedId(item.id);
    try {
      await downloadPatientSheetPdf(item.content);
    } catch (err) {
      console.error(err);
      setGenError(err instanceof Error ? err.message : "PDF save failed");
    } finally {
      setDownloadingSavedId(null);
    }
  }

  const canScrub = nerStatus === "ready" && !!raw.trim() && !busy;
  const canGenerate = !!result?.scrubbed && !generating && !busy && !genOverlay;

  return (
    <section className="scrub">
      {genOverlay && (
        <NerLoading
          overlay
          title="Drafting…"
          messages={GENERATE_MESSAGES}
          modelReady={genReady}
          onComplete={() => void finishGenerate()}
        />
      )}
      {soaping && (
        <div className="soap-fly" aria-hidden="true">
          {SOAP_BUBBLES.map((b, i) => (
            <span
              key={i}
              className="soap-fly-bubble"
              style={{
                width: b.size,
                height: b.size,
                top: b.top,
                left: b.left,
                animationDuration: `${b.dur}s`,
                animationDelay: `${b.delay}s`,
              }}
            />
          ))}
          <img
            src="/soap-bar.png"
            alt=""
            width={292}
            height={236}
            className="soap-fly-bar"
          />
        </div>
      )}
      <header className="scrub-intro">
        <h2 className="scrub-title">Scrub Away PII</h2>
        <p className="scrub-sub">
          Paste a document with PII, redact identifiers here on your device,
          then review the placeholders before anything is sent.
        </p>
      </header>

      <div
        className="scrub-drop"
        onDragOver={(e) => e.preventDefault()}
        onDrop={onDrop}
      >
        <p>Drop a .txt here, paste below, or load a sample discharge note.</p>
        <div className="scrub-actions scrub-drop-actions">
          <label className="btn btn-ghost scrub-file">
            <FileUp size={18} strokeWidth={2} aria-hidden />
            Choose file
            <input
              type="file"
              accept=".txt,text/plain"
              onChange={onPick}
              hidden
            />
          </label>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              void loadNextSample()
                .then((t) => persistDraft(t, null))
                .catch((err) => console.error(err));
            }}
          >
            <FileText size={18} strokeWidth={2} aria-hidden />
            Load sample
          </button>
        </div>
      </div>

      <label className="field">
        <span className="scrub-label">Source text</span>
        <textarea
          className="scrub-input"
          value={raw}
          onChange={(e) => persistDraft(e.target.value, null)}
          rows={12}
          placeholder="Paste discharge text…"
        />
      </label>

      <div className="scrub-actions">
        <button
          type="button"
          className="btn btn-ghost scrub-btn"
          disabled={!canScrub}
          onClick={() => void applyScrub(raw)}
        >
          <img
            className="scrub-btn-soap"
            src="/soap-bar.png"
            alt=""
            width={292}
            height={236}
          />
          Scrub
        </button>
        <button
          type="button"
          className="btn btn-ghost clear-btn"
          onClick={clearAll}
        >
          <Eraser size={18} strokeWidth={2} aria-hidden />
          Clear
        </button>
      </div>

      {result && (
        <>
          <h3 id="scrub-review" className="scrub-heading">
            Review and Generate
          </h3>
          <div className="scrub-review-toolbar">
            <p className="scrub-map-note">
              Click a mark to edit it, or highlight text the scrubber missed to
              redact it.
            </p>
            {reviewUndo && (
              <button
                type="button"
                className="btn-text scrub-review-undo"
                title="Undo last edit (⌘Z / Ctrl+Z)"
                onClick={undoReviewEdit}
              >
                <Undo2 size={14} strokeWidth={2.25} aria-hidden />
                Undo last edit
              </button>
            )}
          </div>
          <div
            ref={reviewRef}
            className="scrub-out scrub-review"
            onMouseUp={onReviewMouseUp}
          >
            {renderScrubbed(result.scrubbed)}
          </div>
          {popover && (
            <div
              ref={popoverRef}
              className="scrub-review-pop"
              style={{ top: popover.top, left: popover.left }}
              role="dialog"
              aria-label={
                popover.kind === "restore"
                  ? "Edit placeholder"
                  : "Redact highlight"
              }
            >
              {popover.kind === "restore" ? (
                <>
                  <p className="scrub-review-pop-label">
                    {friendlyLabel(popover.token)}
                  </p>
                  <button
                    type="button"
                    className="btn-text"
                    onClick={() =>
                      applyReviewEdit(restoreToken(result, popover.token))
                    }
                  >
                    Restore original
                  </button>
                  <p className="scrub-review-pop-label scrub-review-pop-label-spaced">
                    Reidentify as
                  </p>
                  <div className="scrub-review-pop-types">
                    {REDACT_LABELS.filter((label) => {
                      const m = /^\[([A-Z]+)_\d+\]$/.exec(popover.token);
                      return !m || m[1] !== label;
                    }).map((label) => (
                      <button
                        key={label}
                        type="button"
                        className="scrub-review-pop-type"
                        onClick={() =>
                          applyReviewEdit(
                            relabelToken(result, popover.token, label),
                          )
                        }
                      >
                        {TYPE_LABELS[label] ?? label}
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <>
                  <p className="scrub-review-pop-label">Redact as</p>
                  <div className="scrub-review-pop-types">
                    {REDACT_LABELS.map((label) => (
                      <button
                        key={label}
                        type="button"
                        className="scrub-review-pop-type"
                        onClick={() =>
                          applyReviewEdit(
                            redactSpan(
                              result,
                              popover.start,
                              popover.end,
                              label,
                            ),
                          )
                        }
                      >
                        {TYPE_LABELS[label] ?? label}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}
          <h3 className="scrub-heading">Hidden details</h3>
          <p className="scrub-map-note">
            Kept only in this browser until you clear them.
          </p>
          <table className="scrub-map">
            <thead>
              <tr>
                <th scope="col">Detail</th>
                <th scope="col">Original</th>
              </tr>
            </thead>
            <tbody>
              {(mapOpen
                ? Object.entries(result.map)
                : Object.entries(result.map).slice(0, 6)
              ).map(([token, value]) => (
                <tr key={token}>
                  <td>{friendlyLabel(token)}</td>
                  <td>{value}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {Object.keys(result.map).length > 6 && (
            <button
              type="button"
              className="btn-text scrub-map-toggle"
              onClick={() => setMapOpen((o) => !o)}
            >
              {mapOpen
                ? "Show less"
                : `Show all ${Object.keys(result.map).length}`}
            </button>
          )}

          <div className="scrub-actions scrub-gen-actions">
            <button
              type="button"
              className="btn scrub-gen-btn"
              disabled={!canGenerate}
              onClick={() => void applyGenerate()}
            >
              <Sparkles
                className="scrub-gen-icon"
                size={18}
                strokeWidth={2.25}
                aria-hidden
              />
              {generating ? "Drafting…" : "Generate"}
            </button>
          </div>
          {genError && <p className="scrub-gen-error">{genError}</p>}
        </>
      )}

      {sheet && (
        <>
          <h3 id="scrub-sheet" className="scrub-heading">
            Patient sheet
          </h3>
          <p className="scrub-map-note">
            Placeholders put back on this device. Read before you rely on it.
          </p>
          <pre className="scrub-out">{sheet}</pre>
          <div className="scrub-actions scrub-save-actions">
            <button
              type="button"
              className="btn"
              disabled={savingResult || !sheet || !!savedMsg}
              onClick={() => void saveToAccount()}
            >
              {savedMsg ? (
                <>
                  <Check size={18} strokeWidth={2.25} aria-hidden />
                  Saved
                </>
              ) : (
                <>
                  <Save size={18} strokeWidth={2} aria-hidden />
                  {savingResult ? "Saving…" : "Save to account"}
                </>
              )}
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              disabled={savingPdf}
              onClick={() => void saveSheet()}
            >
              <Download size={18} strokeWidth={2} aria-hidden />
              {savingPdf ? "Saving PDF…" : "Save PDF"}
            </button>
          </div>
        </>
      )}

      <div className="scrub-saved">
        <h3 className="scrub-heading">Saved sheets</h3>
        {savedResults.length === 0 ? (
          <p className="scrub-saved-empty">No saved sheets yet.</p>
        ) : (
          <ul className="user-list">
            {savedResults.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  className="btn-text saved-item-title"
                  onClick={() =>
                    setSelectedSaved((prev) =>
                      prev?.id === item.id ? null : item,
                    )
                  }
                >
                  {item.title}
                </button>
                <div className="saved-item-actions">
                  <button
                    type="button"
                    className="btn-text saved-item-action"
                    aria-label={`Download ${item.title} as PDF`}
                    title="Download PDF"
                    disabled={downloadingSavedId === item.id}
                    onClick={() => void downloadSaved(item)}
                  >
                    <Download size={16} strokeWidth={2} aria-hidden />
                  </button>
                  <button
                    type="button"
                    className="btn-text saved-item-action"
                    aria-label={`Delete ${item.title}`}
                    title="Delete"
                    onClick={() => void deleteSaved(item.id)}
                  >
                    <Trash2 size={16} strokeWidth={2} aria-hidden />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
        {selectedSaved && (
          <div className="scrub-saved-preview">
            <pre className="scrub-out">{selectedSaved.content}</pre>
          </div>
        )}
      </div>
    </section>
  );
}

export default Scrubber;
