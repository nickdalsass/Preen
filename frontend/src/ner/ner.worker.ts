import * as transformers from "@huggingface/transformers";
import { extractPii, loadOnnxModel } from "openmed";
import type { NerFromWorker, NerHit, NerToWorker } from "./ner-types";

const MODEL = "OpenMed/OpenMed-PII-ClinicalE5-Small-33M-v1-onnx-android";

type Pipeline = Awaited<ReturnType<typeof loadOnnxModel>>;
let pipeline: Pipeline | null = null;

function post(msg: NerFromWorker) {
  self.postMessage(msg);
}

/** Drop only poisoned same-origin /models probes — keep HF Hub cache. */
async function bustBadModelCache() {
  if (typeof caches === "undefined") return;
  const origin = self.location?.origin ?? "";
  const keys = await caches.keys();
  for (const key of keys) {
    const cache = await caches.open(key);
    for (const req of await cache.keys()) {
      const url = req.url;
      const sameOriginModels =
        origin && url.startsWith(origin) && url.includes("/models/");
      const badQuantized = url.includes("model_int8_quantized");
      if (sameOriginModels || badQuantized) await cache.delete(req);
    }
  }
}

self.onmessage = async (ev: MessageEvent<NerToWorker>) => {
  const msg = ev.data;
  if (msg.type === "init") {
    try {
      transformers.env.allowLocalModels = false;
      transformers.env.allowRemoteModels = true;
      await bustBadModelCache();
      // ponytail: cast — openmed's RawTransformersRuntime lags transformers.js types
      pipeline = await loadOnnxModel(MODEL, {
        runtime: transformers as never,
        variant: "int8",
        // transformers v4 defaults wasm→q8→*_quantized.onnx; repo has model_int8.onnx
        dtype: "fp32",
        allowRemoteModels: true,
        localFilesOnly: false,
      });
      post({ type: "ready" });
    } catch (err) {
      post({
        type: "error",
        message: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  if (msg.type === "analyze") {
    try {
      if (!pipeline) throw new Error("NER model is not ready");
      // extractPii uses aggregation none + BIO decode (simple aggregation breaks offsets)
      const spans = await extractPii(msg.text, { pipeline });
      const hits: NerHit[] = spans.map((s) => ({
        start: s.start,
        end: s.end,
        label: (s.entity_type || s.canonical_label || "").toLowerCase(),
        text: msg.text.slice(s.start, s.end),
      }));
      post({ type: "result", id: msg.id, hits });
    } catch (err) {
      post({
        type: "error",
        id: msg.id,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }
};
