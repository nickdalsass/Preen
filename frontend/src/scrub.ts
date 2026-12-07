export type PlaceholderMap = Record<string, string>;

export type ScrubState = {
  raw: string;
  scrubbed: string;
  map: PlaceholderMap;
};

const STORAGE_KEY = "preen-scrub";

// Regex: high-precision shapes only. DATE/INS/names → NER + review.
const RULES: { label: string; re: RegExp }[] = [
  { label: "EMAIL", re: /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi },
  {
    label: "PHONE",
    re: /(?:\+?1[-.\s]?)?(?:\(?\d{3}\)?[-.\s]?)\d{3}[-.\s]?\d{4}\b/g,
  },
  { label: "SSN", re: /\b\d{3}-\d{2}-\d{4}\b/g },
  { label: "MRN", re: /\bMRN:\s*\d+\b/gi },
  {
    label: "ADDR",
    re: /\b\d{1,5}\s+[A-Za-z0-9.'-]+(?:\s+[A-Za-z0-9.'-]+){0,5}\s+(?:Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Lane|Ln|Drive|Dr|Court|Ct|Way|Place|Pl)\b\.?(?:\s*,?\s*(?:Apt|Unit|Suite|Ste)\.?\s*[A-Za-z0-9-]+)?(?:\s*,\s*[A-Za-z .'-]+,\s*[A-Z]{2}\s+\d{5}(?:-\d{4})?)?/gi,
  },
];

export function scrubText(raw: string): ScrubState {
  const map: PlaceholderMap = {};
  const counts: Record<string, number> = {};
  // Collect matches first so overlapping / order is stable left-to-right
  type Hit = { start: number; end: number; text: string; label: string };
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

  hits.sort((a, b) => a.start - b.start || b.end - a.end);
  const chosen: Hit[] = [];
  let cursor = 0;
  for (const h of hits) {
    if (h.start < cursor) continue;
    chosen.push(h);
    cursor = h.end;
  }

  // Reuse same placeholder when the same raw value appears again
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
