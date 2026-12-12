import { useEffect, useState } from "react";
import { ArrowLeft, FileText, Sparkles, User } from "lucide-react";
import { patientSheetPdfUrl } from "./scrub/PatientSheetPdf";
import { rehydrate, type PlaceholderMap } from "./scrub/scrub";

type Seg =
  | { kind: "text"; text: string }
  | {
      kind: "pii";
      id: string;
      label: string;
      text: string;
      token: string;
    };

const DEMO: Seg[] = [
  {
    kind: "text",
    text: "COASTAL PLAINS MEDICAL CENTER - Orthopedics after-visit summary\n\nPatient: ",
  },
  {
    kind: "pii",
    id: "name",
    label: "Name",
    text: "Chidinma Okafor",
    token: "[NAME_1]",
  },
  { kind: "text", text: "\nSex: Female    Age: 34    DOB: " },
  {
    kind: "pii",
    id: "dob",
    label: "Date",
    text: "03/14/1992",
    token: "[DATE_1]",
  },
  { kind: "text", text: "\nMRN: " },
  {
    kind: "pii",
    id: "mrn",
    label: "MRN",
    text: "SB-441903",
    token: "[MRN_1]",
  },
  { kind: "text", text: "\nPhone: " },
  {
    kind: "pii",
    id: "phone",
    label: "Phone",
    text: "(240) 555-0163",
    token: "[PHONE_1]",
  },
  { kind: "text", text: "\nEmail: " },
  {
    kind: "pii",
    id: "email",
    label: "Email",
    text: "chidinma.okafor92@samplemail.org",
    token: "[EMAIL_1]",
  },
  {
    kind: "text",
    text:
      "\n\nWhat happened\n" +
      "Evaluated for a sprained left ankle after slipping on ice outside work. " +
      "Immediate pain and swelling; no loss of consciousness. X-rays of the left " +
      "ankle showed no fracture. Exam consistent with a grade 1 lateral sprain. " +
      "Distal pulses intact. Fitted with a walking boot and given home-care instructions.\n\n" +
      "Plan\n" +
      "- Rest, ice, compression, and elevation for 3 days.\n" +
      "- Ibuprofen 600 mg by mouth every 8 hours with food for 7 days.\n" +
      "- Acetaminophen 500 mg every 6 hours as needed (max 3 g/day).\n" +
      "- Walking boot for daily activity until follow-up; elevate when sitting.\n\n" +
      "Follow-up\n" +
      "Return to ",
  },
  {
    kind: "pii",
    id: "doc",
    label: "Name",
    text: "Marcus Delacroix-Hall",
    token: "[NAME_2]",
  },
  {
    kind: "text",
    text:
      ", MD at the Orthopedic Annex on 12/16/2026 at 2:15 PM. Bring the boot.\n" +
      "Seated desk work is fine tomorrow; no standing more than 15 minutes per hour for one week.\n\n" +
      "Emergency\n" +
      "Go to the ED for chest pain, sudden shortness of breath, or fever over 100.4 F with calf swelling.",
  },
];

const PII_IDS = DEMO.filter((s) => s.kind === "pii").map((s) => s.id);

const DEMO_MAP: PlaceholderMap = Object.fromEntries(
  DEMO.flatMap((s) => (s.kind === "pii" ? [[s.token, s.text] as const] : [])),
);

/** What the model would return — still scrubbed, same tokens as the note. */
const SHEET_SCRUBBED = `## Summary
[NAME_1] (DOB [DATE_1], MRN [MRN_1]) had a grade 1 left ankle sprain after a slip on ice; no fracture; walking boot fitted.

## Medications
- Ibuprofen 600 mg every 8 hours with food for 7 days
- Acetaminophen 500 mg every 6 hours as needed (max 3 g/day)

## Follow-up
- Return to [NAME_2], MD on 12/16/2026 at 2:15 PM; bring the boot
- Seated desk work ok; limit standing for one week
- Questions: call [PHONE_1] or email [EMAIL_1]

## Warning signs
- Chest pain, sudden shortness of breath, or fever over 100.4 F with calf swelling`;

function renderRehydratedSheet(scrubbedSheet: string, map: PlaceholderMap) {
  // Same browser-only remap as Scrubber (rehydrate); keep token spans so restores stay highlighted.
  const live = rehydrate(scrubbedSheet, map);
  return (
    <pre className="how-note how-sheet" aria-label={live}>
      {scrubbedSheet.split(/(\[[A-Z]+_\d+\])/g).map((part, i) =>
        /^\[[A-Z]+_\d+\]$/.test(part) ? (
          <mark key={i} className="how-token how-token-live">
            {map[part] ?? part}
          </mark>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </pre>
  );
}

const HINTS_SCRUB = [
  "Tap the yellow bits. Those are identifiers.",
  "Each tap scrubs on this device. Nothing is sent yet.",
  "In the real app you review marks, restore misses, and reclassify before drafting.",
] as const;

const HINTS_READY = [
  "Nice. Placeholders only. Draft when you're ready.",
  "In Review you can restore or reclassify marks before you draft.",
  "Only scrubbed text is sent. The map stays on this device.",
] as const;

const HINTS_SHEET = [
  "The server only saw placeholders.",
  "Preen puts the real values back on your device before you save.",
  "Click View sample PDF to open the visit summary in a new tab.",
] as const;

const HINT_DWELL_MS = 4200;
const HINT_FADE_MS = 280;

type Props = {
  onBack: () => void;
  onLogin?: () => void;
  /** When true, hide the guest “Log in to try it for real” CTA. */
  signedIn?: boolean;
};

function HowItWorks({ onBack, onLogin, signedIn = false }: Props) {
  const [scrubbed, setScrubbed] = useState<Set<string>>(() => new Set());
  const [popping, setPopping] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [stepHint, setStepHint] = useState(0);
  const [hintOut, setHintOut] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);

  const done = scrubbed.size >= PII_IDS.length;
  const left = PII_IDS.length - scrubbed.size;
  const hints = sheetOpen ? HINTS_SHEET : done ? HINTS_READY : HINTS_SCRUB;

  useEffect(() => {
    setStepHint(0);
    setHintOut(false);
  }, [done, sheetOpen]);

  useEffect(() => {
    const id = window.setInterval(() => {
      setHintOut(true);
      window.setTimeout(() => {
        setStepHint((n) => (n + 1) % hints.length);
        setHintOut(false);
      }, HINT_FADE_MS);
    }, HINT_DWELL_MS);
    return () => window.clearInterval(id);
  }, [hints]);

  async function openSamplePdf() {
    if (pdfBusy) return;
    setPdfBusy(true);
    // Open synchronously from the click so the popup isn't blocked; fill when ready.
    const tab = window.open("about:blank", "_blank");
    try {
      const live = rehydrate(SHEET_SCRUBBED, DEMO_MAP);
      const url = await patientSheetPdfUrl(live);
      if (tab) {
        tab.location.replace(url);
      } else {
        window.location.assign(url);
      }
    } catch (err) {
      console.error(err);
      tab?.close();
    } finally {
      setPdfBusy(false);
    }
  }

  function scrubOne(id: string) {
    if (scrubbed.has(id)) return;
    setPopping(id);
    window.setTimeout(() => {
      setScrubbed((prev) => new Set(prev).add(id));
      setPopping(null);
    }, 260);
  }

  function scrubAll() {
    const pending = PII_IDS.filter((id) => !scrubbed.has(id));
    if (pending.length === 0) return;
    // Stagger ≥ pop so the last chips don't pile up mid-animation.
    pending.forEach((id, i) => {
      window.setTimeout(() => scrubOne(id), i * 280);
    });
  }

  function resetDemo() {
    setScrubbed(new Set());
    setPopping(null);
    setSheetOpen(false);
  }

  return (
    <div className="how">
      <button type="button" className="btn-text how-back" onClick={onBack}>
        <ArrowLeft size={16} strokeWidth={2.25} aria-hidden />
        Back
      </button>

      <header className="how-hero">
        <img
          className="how-logo"
          src="/preen-logo.png"
          alt=""
          width={419}
          height={281}
        />
        <h1 className="how-brand">Preen</h1>
        <p className="how-lead">
          Identifiers stay in the browser. Only scrubbed text ever leaves your
          device.
        </p>
      </header>

      <ol className="how-steps" aria-label="How Preen works">
        <li className={!done && !sheetOpen ? "active" : undefined}>
          <span className="how-step-n">1</span>
          Scrub identifiers here
        </li>
        <li className={done && !sheetOpen ? "active" : undefined}>
          <span className="how-step-n">2</span>
          Review and reclassify
        </li>
        <li className={sheetOpen ? "active" : undefined}>
          <span className="how-step-n">3</span>
          Draft, then put names back
        </li>
      </ol>

      <section className="how-stage" aria-live="polite">
        <p className={hintOut ? "how-hint how-hint-out" : "how-hint"}>
          {hints[stepHint % hints.length]}
        </p>
        {!sheetOpen ? (
          <>
            <pre className="how-note">
              {DEMO.map((seg, i) => {
                if (seg.kind === "text") {
                  return <span key={i}>{seg.text}</span>;
                }
                const isScrubbed = scrubbed.has(seg.id);
                const isPop = popping === seg.id;
                if (isScrubbed) {
                  return (
                    <mark key={i} className="how-token">
                      {seg.token}
                    </mark>
                  );
                }
                return (
                  <button
                    key={i}
                    type="button"
                    className={
                      isPop ? "how-pii how-pii-pop" : "how-pii"
                    }
                    onClick={() => scrubOne(seg.id)}
                    aria-label={`Scrub ${seg.label}: ${seg.text}`}
                  >
                    {seg.text}
                  </button>
                );
              })}
            </pre>
            <div className="how-stage-actions">
              {!done ? (
                <div className="how-scrub-stack">
                  <button
                    type="button"
                    className="btn btn-ghost how-scrub-all"
                    onClick={scrubAll}
                  >
                    <img
                      className="how-soap"
                      src="/soap-bar.png"
                      alt=""
                      width={292}
                      height={236}
                    />
                    Scrub all
                  </button>
                  <p className="how-count">
                    {left} left to scrub
                  </p>
                </div>
              ) : (
                <button
                  type="button"
                  className="btn how-gen"
                  onClick={() => setSheetOpen(true)}
                >
                  <Sparkles size={18} strokeWidth={2.25} aria-hidden />
                  Draft patient sheet
                </button>
              )}
            </div>
          </>
        ) : (
          <>
            {renderRehydratedSheet(SHEET_SCRUBBED, DEMO_MAP)}
            <div className="how-stage-actions">
              <button
                type="button"
                className="btn btn-ghost"
                disabled={pdfBusy}
                onClick={() => void openSamplePdf()}
              >
                <FileText size={18} strokeWidth={2} aria-hidden />
                {pdfBusy ? "Opening…" : "View sample PDF"}
              </button>
              <button
                type="button"
                className="btn-text"
                onClick={resetDemo}
              >
                Try the demo again
              </button>
            </div>
          </>
        )}
      </section>

      {!signedIn && onLogin && (
        <div className="how-cta">
          <button type="button" className="btn btn-ghost" onClick={onLogin}>
            <User className="icon-user" size={16} strokeWidth={2} aria-hidden />
            Log in to try it for real
          </button>
        </div>
      )}
    </div>
  );
}

export default HowItWorks;
