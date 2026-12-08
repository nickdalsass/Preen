import type { NerHit } from "../ner/ner-types";

export type PlaceholderMap = Record<string, string>;

export type ScrubState = {
  raw: string;
  scrubbed: string;
  map: PlaceholderMap;
};

type Hit = { start: number; end: number; text: string; label: string };

const STORAGE_KEY = "preen-scrub";

// Regex: high-precision shapes. Names/dates → NER. INS kept — NER often misses it.
const RULES: { label: string; re: RegExp }[] = [
  { label: "EMAIL", re: /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi },
  {
    label: "PHONE",
    re: /(?:\+?1[-.\s]?)?(?:\(?\d{3}\)?[-.\s]?)\d{3}[-.\s]?\d{4}\b/g,
  },
  { label: "SSN", re: /\b\d{3}-\d{2}-\d{4}\b/g },
  // Digits only — leave the "MRN:" label in the note
  { label: "MRN", re: /(?<=\bMRN:\s*)\d+\b/gi },
  { label: "INS", re: /\b[A-Z]{2,4}-\d{2,4}-\d{4,6}\b/g },
  {
    label: "ADDR",
    re: /\b\d{1,5}\s+[A-Za-z0-9.'-]+(?:\s+[A-Za-z0-9.'-]+){0,5}\s+(?:Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Lane|Ln|Drive|Dr|Court|Ct|Way|Place|Pl)\b\.?(?:\s*,?\s*(?:Apt|Unit|Suite|Ste)\.?\s*[A-Za-z0-9-]+)?(?:\s*,\s*[A-Za-z .'-]+,\s*[A-Z]{2}\s+\d{5}(?:-\d{4})?)?/gi,
  },
];

/** OpenMed labels we keep; everything else is ignored (meds stay). */
const NER_TO_LABEL: Record<string, string> = {
  first_name: "NAME",
  last_name: "NAME",
  date: "DATE",
  date_of_birth: "DATE",
  date_time: "DATE",
  health_plan_beneficiary_number: "INS",
  street_address: "ADDR",
  city: "ADDR",
  state: "ADDR",
  postcode: "ADDR",
  // backup for shapes regex already covers
  email: "EMAIL",
  phone_number: "PHONE",
  fax_number: "PHONE",
  ssn: "SSN",
  medical_record_number: "MRN",
};

function regexHits(raw: string): Hit[] {
  const hits: Hit[] = [];
  for (const { label, re } of RULES) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(raw)) !== null) {
      hits.push({
        start: m.index,
        end: m.index + m[0].length,
        text: m[0],
        label,
      });
    }
  }
  return hits;
}

function nerHitsToScrub(raw: string, nerHits: NerHit[]): Hit[] {
  const hits: Hit[] = [];
  for (const h of nerHits) {
    const label = NER_TO_LABEL[h.label];
    if (!label) continue;
    if (h.start < 0 || h.end > raw.length || h.end <= h.start) continue;
    hits.push({
      start: h.start,
      end: h.end,
      text: raw.slice(h.start, h.end),
      label,
    });
  }
  return hits;
}

/** Regex first, then NER into gaps only. */
function mergeHits(regex: Hit[], ner: Hit[]): Hit[] {
  const chosen: Hit[] = [];
  let cursor = 0;
  for (const h of [...regex].sort((a, b) => a.start - b.start || b.end - a.end)) {
    if (h.start < cursor) continue;
    chosen.push(h);
    cursor = h.end;
  }
  for (const h of [...ner].sort((a, b) => a.start - b.start || b.end - a.end)) {
    if (chosen.some((c) => h.start < c.end && h.end > c.start)) continue;
    chosen.push(h);
  }
  return chosen.sort((a, b) => a.start - b.start);
}

function applyHits(raw: string, chosen: Hit[]): ScrubState {
  const map: PlaceholderMap = {};
  const counts: Record<string, number> = {};
  const valueToToken = new Map<string, string>();
  let out = "";
  let i = 0;
  for (const h of chosen) {
    out += raw.slice(i, h.start);
    const key = `${h.label}:${h.text}`;
    let token = valueToToken.get(key);
    if (!token) {
      counts[h.label] = (counts[h.label] || 0) + 1;
      token = `[${h.label}_${counts[h.label]}]`;
      valueToToken.set(key, token);
      map[token] = h.text;
    }
    out += token;
    i = h.end;
  }
  out += raw.slice(i);
  return { raw, scrubbed: out, map };
}

/** Regex-only scrub (tests / fallback). */
export function scrubText(raw: string): ScrubState {
  return applyHits(raw, mergeHits(regexHits(raw), []));
}

/** Regex + allowlisted NER spans. Regex wins on overlap. */
export function scrubTextWithNer(raw: string, nerHits: NerHit[]): ScrubState {
  return applyHits(raw, mergeHits(regexHits(raw), nerHitsToScrub(raw, nerHits)));
}

export function loadScrubState(): ScrubState | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ScrubState;
    if (typeof parsed.raw !== "string" || typeof parsed.scrubbed !== "string") {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function saveScrubState(state: ScrubState): void {
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

export function clearScrubState(): void {
  sessionStorage.removeItem(STORAGE_KEY);
}
