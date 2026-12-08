import { useEffect, useState } from "react";
import type { ChangeEvent, DragEvent } from "react";
import { Eraser, FileText, FileUp } from "lucide-react";
import { DISCHARGE_FIXTURE } from "./fixture";
import {
  analyzeNer,
  getNerStatus,
  subscribeNer,
  type NerStatus,
} from "./ner";
import {
  clearScrubState,
  loadScrubState,
  saveScrubState,
  scrubTextWithNer,
  type ScrubState,
} from "./scrub";

const TYPE_LABELS: Record<string, string> = {
  EMAIL: "Email address",
  PHONE: "Phone number",
  SSN: "Social Security number",
  MRN: "Medical record number",
  INS: "Insurance ID",
  DATE: "Date",
  ADDR: "Street address",
  NAME: "Patient name",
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

function highlightScrubbed(text: string) {
  const parts = text.split(/(\[[A-Z]+_\d+\])/g);
  return parts.map((part, i) =>
    /^\[[A-Z]+_\d+\]$/.test(part) ? (
      <mark key={i} className="scrub-mark">
        {part}
      </mark>
    ) : (
      <span key={i}>{part}</span>
    ),
  );
}

function Scrubber() {
  const saved = loadScrubState();
  const [raw, setRaw] = useState(saved?.raw ?? "");
  const [result, setResult] = useState<ScrubState | null>(
    saved?.scrubbed ? saved : null,
  );
  const [nerStatus, setNerStatus] = useState<NerStatus>(getNerStatus);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    return subscribeNer((s) => setNerStatus(s));
  }, []);

  function persistDraft(text: string, next: ScrubState | null) {
    setRaw(text);
    setResult(next);
    if (!text && !next) {
      clearScrubState();
      return;
    }
    saveScrubState(
      next ?? { raw: text, scrubbed: "", map: {} },
    );
  }

  async function applyScrub(text: string) {
    if (nerStatus !== "ready" || busy) return;
    setBusy(true);
    try {
      const hits = await analyzeNer(text);
      persistDraft(text, scrubTextWithNer(text, hits));
    } catch (err) {
      console.error(err);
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

  const canScrub = nerStatus === "ready" && !!raw.trim() && !busy;

  return (
    <section className="scrub">
      <header className="scrub-intro">
        <h2 className="scrub-title">Scrub Away PII</h2>
        <p className="scrub-sub">
          Paste a discharge sheet, redact identifiers here on your device, then
          review the placeholders before anything is sent.
        </p>
      </header>

      <div
        className="scrub-drop"
        onDragOver={(e) => e.preventDefault()}
        onDrop={onDrop}
      >
        <p>Drop a .txt here, paste below, or load the sample discharge note.</p>
        <div className="scrub-actions scrub-drop-actions">
          <label className="btn btn-ghost scrub-file">
            <FileUp size={18} strokeWidth={2} aria-hidden />
            Choose file
            <input type="file" accept=".txt,text/plain" onChange={onPick} hidden />
          </label>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => persistDraft(DISCHARGE_FIXTURE, null)}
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
          rows={11}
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
        <button type="button" className="btn btn-ghost clear-btn" onClick={clearAll}>
          <Eraser size={18} strokeWidth={2} aria-hidden />
          Clear
        </button>
      </div>

      {result && (
        <>
          <h3 className="scrub-heading">Review</h3>
          <pre className="scrub-out">{highlightScrubbed(result.scrubbed)}</pre>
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
              {Object.entries(result.map).map(([token, value]) => (
                <tr key={token}>
                  <td>{friendlyLabel(token)}</td>
                  <td>{value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}

export default Scrubber;
