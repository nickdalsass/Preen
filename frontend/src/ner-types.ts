/** Shared main↔worker messages for OpenMed NER. */

export type NerHit = {
  start: number;
  end: number;
  label: string;
  text: string;
};

export type NerToWorker =
  | { type: "init" }
  | { type: "analyze"; id: number; text: string };

export type NerFromWorker =
  | { type: "ready" }
  | { type: "error"; message: string; id?: number }
  | { type: "result"; id: number; hits: NerHit[] };
