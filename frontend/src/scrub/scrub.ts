import type { NerHit } from "../ner/ner-types";

export type PlaceholderMap = Record<string, string>;

export type ScrubState = {
  raw: string;
  scrubbed: string;
  map: PlaceholderMap;
};

type Hit = { start: number; end: number; text: string; label: string };

const STORAGE_KEY = "preen-scrub";

const WORD = /[A-Za-z0-9]/;

/** Clinical credentials NER often tags as state/addr. */
const NOT_ADDR = new Set([
  "md",
  "do",
  "rn",
  "np",
  "pa",
  "jp",
  "jd",
  "phd",
  "dds",
  "dmd",
  "lcsw",
  "lpn",
  "crna",
  "mbbs",
]);

// Regex: high-precision shapes. Names/dates → NER.
const RULES: { label: string; re: RegExp; group?: number }[] = [
  { label: "EMAIL", re: /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi },
  {
    label: "PHONE",
    re: /(?:\+?1[-.\s]?)?(?:\(\d{3}\)|\d{3})[-.\s]?\d{3}[-.\s]?\d{4}\b/g,
  },
  { label: "SSN", re: /\b\d{3}-\d{2}-\d{4}\b/g },
  { label: "SSN", re: /\*{2,3}-\*{2}-\d{4}\b/g },
  {
    label: "MRN",
    re: /\bMRN:?\s*([A-Z0-9]+(?:-[A-Z0-9]+)*)\b/gi,
    group: 1,
  },
  { label: "INS", re: /\b[A-Z]{2,4}-\d{2,4}-\d{4,6}\b/g },
  {
    label: "ADDR",
    re: /\b\d{1,5}\s+[A-Za-z0-9.'-]+(?:\s+[A-Za-z0-9.'-]+){0,5}\s+(?:Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Lane|Ln|Drive|Dr|Court|Ct|Way|Place|Pl|Terrace|Ter)\b\.?(?:\s*,?\s*(?:Apt|Unit|Suite|Ste)\.?\s*[A-Za-z0-9-]+)?(?:\s*,\s*[A-Za-z .'-]+,\s*[A-Z]{2}\s+\d{5}(?:-\d{4})?)?/gi,
  },
];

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
  email: "EMAIL",
  phone_number: "PHONE",
  fax_number: "PHONE",
  ssn: "SSN",
  medical_record_number: "MRN",
};

function onWordBoundary(raw: string, start: number, end: number): boolean {
  if (start > 0 && WORD.test(raw[start - 1]!)) return false;
  if (end < raw.length && WORD.test(raw[end]!)) return false;
  return true;
}

/** Expand a partial name hit to the full letter/hyphen token (fixes Delacroi|x-Hall). */
function snapNameToken(raw: string, start: number, end: number): { start: number; end: number } {
  let s = start;
  let e = end;
  while (s > 0 && /[A-Za-z]/.test(raw[s - 1]!)) s--;
  while (e < raw.length && /[A-Za-z]/.test(raw[e]!)) e++;
  // Delacroix-Hall: pull hyphenated surname pieces into one token
  while (e < raw.length && raw[e] === "-" && /[A-Za-z]/.test(raw[e + 1] ?? "")) {
    e++;
    while (e < raw.length && /[A-Za-z]/.test(raw[e]!)) e++;
  }
  while (s > 1 && raw[s - 1] === "-" && /[A-Za-z]/.test(raw[s - 2]!)) {
    s--;
    while (s > 0 && /[A-Za-z]/.test(raw[s - 1]!)) s--;
  }
  // Keep the dot on middle initials: "J."
  if (e - s === 1 && raw[e] === ".") e++;
  return { start: s, end: e };
}

function nerHitOk(raw: string, h: NerHit, label: string): boolean {
  if (h.start < 0 || h.end > raw.length || h.end <= h.start) return false;
  const text = raw.slice(h.start, h.end).trim();
  if (!text) return false;

  // Middle initial only when written as "J." — not Sex: F
  if (label === "NAME" && text.length === 1) {
    if (!/^[A-Za-z]$/.test(text) || raw[h.end] !== ".") return false;
  } else if (text.length < 2) {
    return false;
  }

  if (label === "NAME") {
    // still reject mid-token chops that snap can't fix (digits etc.)
    return true;
  }

  if (!onWordBoundary(raw, h.start, h.end)) return false;

  if (label === "ADDR") {
    if (NOT_ADDR.has(text.toLowerCase())) return false;
    if (/^\d+$/.test(text) && !/^\d{5}(-\d{4})?$/.test(text)) return false;
    if (text.length < 3) return false;
  }
  if (
    label === "SSN" &&
    !/^\d{3}-\d{2}-\d{4}$/.test(text) &&
    !/^\*{2,3}-\*{2}-\d{4}$/.test(text)
  ) {
    return false;
  }
  if (label === "PHONE" && text.replace(/\D/g, "").length < 10) return false;
  if (label === "MRN" && text.length < 4) return false;
  return true;
}

function regexHits(raw: string): Hit[] {
  const hits: Hit[] = [];
  for (const { label, re, group } of RULES) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(raw)) !== null) {
      if (group != null) {
        const g = m[group];
        if (!g) continue;
        const start = m.index + m[0].lastIndexOf(g);
        hits.push({ start, end: start + g.length, text: g, label });
      } else {
        hits.push({
          start: m.index,
          end: m.index + m[0].length,
          text: m[0],
          label,
        });
      }
    }
  }
  return hits;
}

function collapseOverlaps(hits: Hit[]): Hit[] {
  const sorted = [...hits].sort((a, b) => a.start - b.start || b.end - a.end);
  const out: Hit[] = [];
  for (const h of sorted) {
    const prev = out[out.length - 1];
    if (prev && h.start < prev.end) {
      if (h.end - h.start > prev.end - prev.start) out[out.length - 1] = h;
      continue;
    }
    out.push({ ...h });
  }
  return out;
}

function mergeNameHits(raw: string, hits: Hit[]): Hit[] {
  const sorted = [...hits].sort((a, b) => a.start - b.start || b.end - a.end);
  const out: Hit[] = [];
  for (const h of sorted) {
    const prev = out[out.length - 1];
    if (
      prev &&
      prev.label === "NAME" &&
      h.label === "NAME" &&
      h.start >= prev.end &&
      h.start - prev.end <= 2
    ) {
      const gap = raw.slice(prev.end, h.start);
      // join "OKAFOR, Chidinma" and "J." — allow comma between name parts
      if (gap === "" || /^[\s.,'-]+$/.test(gap)) {
        prev.end = h.end;
        prev.text = raw.slice(prev.start, h.end);
        continue;
      }
    }
    out.push({ ...h });
  }
  return out;
}

function expandRepeats(raw: string, hits: Hit[]): Hit[] {
  const out = [...hits];
  for (const h of hits) {
    if (
      h.label !== "NAME" &&
      h.label !== "MRN" &&
      h.label !== "SSN" &&
      h.label !== "DATE"
    ) {
      continue;
    }
    if (h.text.length < 4) continue;
    let from = 0;
    for (;;) {
      const i = raw.indexOf(h.text, from);
      if (i < 0) break;
      const end = i + h.text.length;
      if (
        onWordBoundary(raw, i, end) &&
        !out.some((c) => i < c.end && end > c.start)
      ) {
        out.push({ start: i, end, text: h.text, label: h.label });
      }
      from = i + 1;
    }
  }
  return out;
}

function nerHitsToScrub(raw: string, nerHits: NerHit[]): Hit[] {
  const hits: Hit[] = [];
  for (const h of nerHits) {
    const label = NER_TO_LABEL[h.label];
    if (!label) continue;
    if (!nerHitOk(raw, h, label)) continue;

    let start = h.start;
    let end = h.end;
    if (label === "NAME") {
      ({ start, end } = snapNameToken(raw, start, end));
    }
    hits.push({
      start,
      end,
      text: raw.slice(start, end),
      label,
    });
  }
  return mergeNameHits(raw, expandRepeats(raw, collapseOverlaps(hits)));
}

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

export function scrubText(raw: string): ScrubState {
  return applyHits(raw, mergeHits(regexHits(raw), []));
}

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

/** Swap [LABEL_n] tokens back using the browser-only map. */
export function rehydrate(text: string, map: PlaceholderMap): string {
  return text.replace(/\[[A-Z]+_\d+\]/g, (token) => map[token] ?? token);
}

export const REDACT_LABELS = [
  "NAME",
  "DATE",
  "PHONE",
  "EMAIL",
  "SSN",
  "MRN",
  "INS",
  "ADDR",
  "OTHER",
] as const;

export type RedactLabel = (typeof REDACT_LABELS)[number];

const TOKEN_RE = /\[[A-Z]+_\d+\]/g;

function tokenOverlaps(
  scrubbed: string,
  start: number,
  end: number,
): boolean {
  TOKEN_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = TOKEN_RE.exec(scrubbed))) {
    const t0 = m.index;
    const t1 = t0 + m[0].length;
    if (t0 < end && t1 > start) return true;
  }
  return false;
}

function allocToken(
  map: PlaceholderMap,
  label: string,
  value: string,
): string {
  for (const [tok, v] of Object.entries(map)) {
    if (v === value && tok.startsWith(`[${label}_`)) return tok;
  }
  let n = 1;
  while (`[${label}_${n}]` in map) n += 1;
  return `[${label}_${n}]`;
}

/** Put a placeholder back to its original value in scrubbed text. */
export function restoreToken(state: ScrubState, token: string): ScrubState {
  const value = state.map[token];
  if (value === undefined) return state;
  const scrubbed = state.scrubbed.split(token).join(value);
  const map = { ...state.map };
  delete map[token];
  return { raw: state.raw, scrubbed, map };
}

/** Change a placeholder's type, e.g. [NAME_1] → [ADDR_2], keeping the value. */
export function relabelToken(
  state: ScrubState,
  token: string,
  label: string,
): ScrubState {
  const value = state.map[token];
  if (value === undefined) return state;
  const cur = /^\[([A-Z]+)_\d+\]$/.exec(token);
  if (cur && cur[1] === label) return state;
  const mapWithout = { ...state.map };
  delete mapWithout[token];
  const next = allocToken(mapWithout, label, value);
  const scrubbed = state.scrubbed.split(token).join(next);
  return {
    raw: state.raw,
    scrubbed,
    map: { ...mapWithout, [next]: value },
  };
}

/** Redact a character span in scrubbed text as [LABEL_n]. */
export function redactSpan(
  state: ScrubState,
  start: number,
  end: number,
  label: string,
): ScrubState {
  if (start < 0 || end > state.scrubbed.length || start >= end) return state;
  const value = state.scrubbed.slice(start, end);
  if (!value.trim()) return state;
  if (tokenOverlaps(state.scrubbed, start, end)) return state;
  const token = allocToken(state.map, label, value);
  const map = { ...state.map, [token]: value };
  const scrubbed =
    state.scrubbed.slice(0, start) + token + state.scrubbed.slice(end);
  return { raw: state.raw, scrubbed, map };
}
