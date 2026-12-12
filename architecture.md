# Preen architecture

Two EC2 instances in one VPC. The internet gateway only reaches the public edge host; the app stack stays private.

## Machines

| Role | Subnet | Runs | Instance (CPU) |
|------|--------|------|----------------|
| **Edge** | public | nginx — React static + `/api` reverse proxy | `t3.micro` or `t3.small` |
| **App** | private | FastAPI + MySQL + vLLM (SmolLM2-360M-Instruct) | **`t3.xlarge` / `t3a.xlarge` (16 GiB, 4 vCPU)** preferred; `t3.large` (8 GiB) is the tight minimum |

Browser-side PII scrubbing (regex + ONNX NER via Transformers.js) runs on the user's device, not on either EC2.

### Why these sizes

- **Edge** only serves static files and proxies; a micro/small box is enough.
- **App** hosts the heavy piece: CPU vLLM. Locally, 360M already uses ~4 GiB for vLLM alone, plus MySQL and the API. **16 GiB / 4 vCPU** leaves headroom; **8 GiB** can work but is tight. No GPU — SmolLM2-360M is meant to stay on CPU.
- If you later bump to SmolLM2-1.7B, treat **16 GiB private** as the floor (not optional).

## Request flow

```
Browser
  │  HTTPS
  ▼
┌─────────────────────────────────────┐
│  EC2 public — t3.micro / t3.small   │
│  nginx                              │
│   • /        → static React (dist)  │
│   • /api/*   → proxy to private app │
└──────────────────┬──────────────────┘
                   │  private network only
                   ▼
┌─────────────────────────────────────┐
│  EC2 private — t3.xlarge (16 GiB)   │
│  FastAPI  ←── only public-facing    │
│    │         service on this host   │
│    ├── MySQL                        │
│    └── vLLM (SmolLM2-360M, CPU)     │
└─────────────────────────────────────┘
```

1. User loads the SPA from nginx (static files on the edge host).
2. After login, the browser loads the NER model in a Web Worker and scrubs text locally.
3. Generate/save calls go to same origin `/api/...`; nginx forwards them to FastAPI on the private host.
4. FastAPI talks to MySQL and vLLM on the private network. Those ports are not exposed to the internet.

## Trust boundaries

- **Public listeners:** nginx HTTPS (and HTTP→HTTPS if used) on the edge EC2 only.
- **Security groups:** allow the world → nginx; allow nginx host → FastAPI only; deny direct access to MySQL and vLLM from outside the private host.
- **Data:** raw patient text never leaves the browser. The server stores and models only scrubbed text (placeholders). Placeholder mapping stays in browser memory.

## Local vs deploy

Local docker compose mirrors the same split: `nginx` (static + `/api` proxy), `app` (FastAPI), `mysql`, and CPU `vllm` (SmolLM2-360M-Instruct). Only nginx publishes a host port (`8080`). Deploy places nginx+static on the public EC2 and app+mysql+vllm on the private EC2.
