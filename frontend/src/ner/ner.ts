import type { NerFromWorker, NerHit, NerToWorker } from "./ner-types";

export type NerStatus = "idle" | "loading" | "ready" | "error";

type StatusListener = (status: NerStatus, message?: string) => void;

let worker: Worker | null = null;
let status: NerStatus = "idle";
let lastError = "";
let nextId = 1;
const pending = new Map<
  number,
  { resolve: (hits: NerHit[]) => void; reject: (err: Error) => void }
>();
const listeners = new Set<StatusListener>();

function setStatus(next: NerStatus, message = "") {
  status = next;
  lastError = message;
  for (const fn of listeners) fn(status, lastError);
}

function post(msg: NerToWorker) {
  worker?.postMessage(msg);
}

function onWorkerMessage(ev: MessageEvent<NerFromWorker>) {
  const msg = ev.data;
  if (msg.type === "ready") {
    setStatus("ready");
    return;
  }
  if (msg.type === "error") {
    if (msg.id != null) {
      pending.get(msg.id)?.reject(new Error(msg.message));
      pending.delete(msg.id);
      return;
    }
    setStatus("error", msg.message || "NER failed to load");
    return;
  }
  if (msg.type === "result") {
    pending.get(msg.id)?.resolve(msg.hits);
    pending.delete(msg.id);
  }
}

/** Start (or restart) the NER worker. Safe to call when already loading/ready. */
export function startNer() {
  if (status === "loading" || status === "ready") return;
  stopNer();
  setStatus("loading");
  worker = new Worker(new URL("./ner.worker.ts", import.meta.url), {
    type: "module",
  });
  worker.onmessage = onWorkerMessage;
  worker.onerror = () => {
    setStatus("error", "This browser cannot run the scrubber model.");
  };
  post({ type: "init" });
}

export function stopNer() {
  for (const [, p] of pending) {
    p.reject(new Error("NER stopped"));
  }
  pending.clear();
  worker?.terminate();
  worker = null;
  setStatus("idle");
}

export function getNerStatus() {
  return status;
}

export function getNerError() {
  return lastError;
}

export function subscribeNer(fn: StatusListener) {
  listeners.add(fn);
  fn(status, lastError);
  return () => {
    listeners.delete(fn);
  };
}

export function analyzeNer(text: string): Promise<NerHit[]> {
  if (status !== "ready" || !worker) {
    return Promise.reject(new Error("NER model is not ready"));
  }
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    post({ type: "analyze", id, text });
  });
}
