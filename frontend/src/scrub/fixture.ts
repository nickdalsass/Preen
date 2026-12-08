/** Synthetic notes from /synthetic_pii_samples.txt — rotate on Load sample. */

let samples: string[] | null = null;
let next = 0;

function parseSamples(text: string): string[] {
  return text
    .split(/##### SAMPLE \d+ #####/)
    .slice(1)
    .map((s) => s.trim())
    .filter(Boolean);
}

export async function loadNextSample(): Promise<string> {
  if (!samples) {
    const res = await fetch("/synthetic_pii_samples.txt");
    if (!res.ok) throw new Error("Could not load samples");
    samples = parseSamples(await res.text());
    if (!samples.length) throw new Error("No samples found");
  }
  const text = samples[next % samples.length]!;
  next += 1;
  return text;
}
