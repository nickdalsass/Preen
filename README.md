<p align="center">
  <img src="frontend/public/preen-logo.png" alt="Preen" width="180" />
</p>

<h1 align="center">Preen</h1>

This project was inspired by some work I saw done this summer involving scrubbing sensitive health data. The way we did this was by sending the images directly to an (Anthropic) model which scrubbed patient data out of the images. I thought I would attempt a different approach at a smaller scale by utilizing a local model running in the client's *browser* to scrape *sensitive* (obviously mock) data from a plain text file. 

This is a prototype of what is possible for simpler tasks to avoid this extra step of API billing and utilize the client's compute. The main ideas will be the same, just one level of abstraction below what it would look like in practice.

## problem

A healthcare worker at a small clinic who has to explain paperwork (discharge instructions or a visit summary) to a patient who is not going to read three pages of medical language.

The easy way to simplify a document is to paste it into a third-party AI tool, but that means handing said third party the patient's sensitive information. Most small clinics don't have a good answer for that, so the document just goes unexplained (or poorly brushed over).

Solution: The identifying details are found and replaced with placeholders in the browser (client-side), the user checks the result, and only the scrubbed text is sent to the server (which hosts what would be equivalent to our "inference model"). This will just be a small language model on a private server which will rewrite it into sections a patient can use. The placeholders are swapped back on the user's own device.

## example

The user drops a discharge note (or hits Load sample). One of the built-in fixtures looks like this:

```
COASTAL PLAINS MEDICAL CENTER — Orthopedics after-visit summary

Patient: Chidinma Okafor
Sex: Female
Age: 34
Date of Birth: 03/14/1992
MRN: SB-441903
SSN: 218-55-0193
Insurance: BlueHarbor PPO
Member ID: BH-773-10294
Home address: 7714 Larkspur Terrace, Bowie, MD 20715
Cell: (240) 555-0163
Email: chidinma.okafor92@samplemail.org

Visit date: 12/02/2026
Provider: Marcus Delacroix-Hall, MD

What happened
Chidinma Okafor was seen for a sprained left ankle after slipping on ice.
No loss of consciousness. X-rays showed no fracture. Exam consistent with a
grade 1 lateral sprain. Fitted with a walking boot. Her husband Emeka Okafor
drove her to clinic; he was advised she should not drive while using the boot.

Plan
- Rest, ice, compression, and elevation for 3 days.
- Ibuprofen 600 mg by mouth every 8 hours with food for 7 days.
- Acetaminophen 500 mg every 6 hours as needed (max 3 g/day).
- Walking boot until follow-up; elevate ankle when sitting.
- Call for increasing redness, fever, or calf pain.

Follow-up
Return to Marcus Delacroix-Hall, MD on 12/16/2026 at 2:15 PM. Bring the boot.
If pain worsens sooner, call (410) 555-0178 or email chidinma.okafor92@samplemail.org.

Work note
Seated desk work ok tomorrow. No standing more than 15 minutes per hour for one week.

Emergency
Go to the ED for chest pain, sudden shortness of breath, or fever over 100.4 F
with calf swelling.

Signed: Marcus Delacroix-Hall, MD
Address on file: 7714 Larkspur Terrace, Bowie, MD 20715
Phone: (240) 555-0163 | MRN: SB-441903
```

The browser scrubs it and the user sees the highlighted spans, fixes anything missed, and clicks Generate. The server sends the scrubbed text to vLLM, which returns a sheet with headings (meds, follow-up, etc.), finally, the browser puts the real values back, the user reads it over, and saves it.

## cloud resources

Two EC2s in one VPC. Public edge host (`t3.micro`/`t3.small`): nginx (React static + `/api` reverse proxy) — this is what the internet gateway hits. Private app host (`t3.xlarge` 16 GiB preferred, `t3.large` 8 GiB minimum): FastAPI, MySQL, and CPU vLLM (SmolLM2-360M). Browser NER runs on the user's device.
Private network / security groups: only nginx can reach the API; MySQL and vLLM stay off the public internet. See [architecture.md](architecture.md) for the sizing rationale.
Database volume: saved results survive restarts.
vLLM server: `HuggingFaceTB/SmolLM2-360M-Instruct` for condensing scrubbed discharge text.

## architecture

See [architecture.md](architecture.md) for the two-machine layout. Short version:

```
 Browser
  │  HTTPS
  ▼
 nginx (public EC2)  →  static React
                     →  /api  →  FastAPI (private EC2)
                                   ├── MySQL
                                   └── vLLM (SmolLM2)
```

Raw text never leaves the browser. Only scrubbed text goes to the API.

## stack

- Backend: Python, FastAPI, pymysql, argon2 for password hashing
- Frontend: React + TypeScript (Vite), served by nginx
- Edge: nginx (static files + reverse proxy to the API)
- Database: MySQL
- Model: `HuggingFaceTB/SmolLM2-360M-Instruct` served with vLLM
- Browser scrubber: regex rules plus a small NER model

## browser-side model

The identifier scrubber runs in the browser: `OpenMed/OpenMed-PII-ClinicalE5-Small-33M-v1-onnx-android` (ONNX, 33M parameters) via Transformers.js, as a token classifier, with a regex layer alongside it. The server-side model is separate `HuggingFaceTB/SmolLM2-360M-Instruct` on vLLM and only ever sees scrubbed text.

### how scrubbing works

Two passes, then a merge — all on the device:

1. **Regex** catches fixed shapes: email, phone, SSN, MRN digits after `MRN:`, insurance codes like `HLX-882-91045`, and street addresses.
2. **NER** (the OpenMed model) tags messier identifiers regex cannot shape-match, mainly names and DOB-style dates. Only an allowlist of entity types is kept so medications and clinical detail are not wiped.
3. **Merge** prefers regex on overlaps, fills gaps from NER, and reuses the same placeholder when the same value appears again (e.g. `[EMAIL_1]`). Originals stay in a browser-only map for review; nothing raw is sent to the server.

Weights download once per browser and stay in the browser cache; later visits load from cache (no download) but still will take a few seconds to start in memory. A fresh download happens on a new device or browser, after clearing site data, in a private window, or if the browser evicts the cache.

The model loads in a Web Worker right after login (behind a short loading screen). Scrubbing is unavailable until that finishes, or if the browser cannot run the model.

Scrubbing cost lands on the user's device, not the EC2 instance, so it does not compete with vLLM for memory. trade-off --> slower first visit and no scrubber on devices that cannot run it.

## setup

### configure

Set up .env and fill in your own values. Nothing secret is committed.

### start dockerized services 

```
docker compose up -d --build
```

The first start pulls the CPU vLLM image and downloads SmolLM2 weights into the `hf_cache` volume — give it several minutes. vLLM stays on the private compose network (`http://vllm:8000`); the app reads `VLLM_BASE_URL` / `VLLM_MODEL` from `.env`. Only nginx is published on host `8080`.

### create an admin account for my dev work

```
docker compose exec app python -m app.create_admin
```

### Use it

1. Sign in as the admin and create a regular user.
2. In a separate browser session, sign in as that user.
3. Paste or drop a `.txt` file, review the redactions, generate, save.
4. Sign out and back in to see the saved result.

There is no self-registration. Only the admin can create or delete accounts, and the server enforces that.

### shut it down

```
docker compose down            # stops containers, keeps data volume
docker compose down -v         # stop and also delete db volume
```
## design decision

**scrubbing happens in the browser, not on the server.**

During generation, the server and vLLM only ever receive placeholders, so inference logs never see raw patient identifiers. The cost is that the server cannot verify that a client actually scrubbed anything. A modified client could send raw text, so the scrubber protects honest users and is not an access-control boundary. As a second layer the server rejects input that matches obvious SSN or phone patterns. When a user explicitly clicks Save, the browser sends the rehydrated sheet to `POST /api/results` (`saved_sheets`) so they can retrieve a readable sheet across sessions and devices—trading zero-PII DB storage for usability.

**If many requests arrived at once:** CPU vLLM would choke first—it's pinned to 2 vCPUs (`m7i-flex.large`) and one sequence at a time (`max-num-seqs=1`), so requests would queue behind inference while nginx, FastAPI, and MySQL sit mostly idle.

## deployment checks & measurement

Deployed on AWS (`us-east-1`) in a custom VPC (`10.0.0.0/16`): public `Final-Edge` (`t3.small`, nginx `:80`) + private `Final-App` (`m7i-flex.large`, FastAPI `:8000`, MySQL 8.4, CPU vLLM, no public IP) with `Final-NAT-GW` for outbound image/weight pulls.

- `GET /` → `200 OK`; `GET /api/health` → `{"status":"ok"}`.
- Direct requests to `10.0.2.66:8000` from outside the VPC timed out (blocked).
- Unauthenticated `/api/generate` and `/api/results` fail (`401`); regular users get `403` on user management; saved sheets survive container restarts; deleting a user invalidates their session and blocks login (`401`).
- **Measurement:** `HuggingFaceTB/SmolLM2-360M-Instruct` on 2 vCPUs (`OMP_NUM_THREADS=2`) ran at ~6.8 tokens/s, taking ~30–39s end-to-end for `POST /api/generate` (raised nginx `proxy_read_timeout` to `300s` to avoid `504` timeouts).

## limitations

A 360M-parameter model is still small. It follows a fixed format reasonably well but can drop or invent details, so the output is a draft that a person has to read before relying on it.
Regex and NER miss things, especially unusual names and loosely formatted dates. That is why there is a review step.
Raw input and the placeholder mapping stay in the browser; only the final saved sheet is persisted in MySQL.

## ai use

Used AI coding/deployment assistants to help build and polish the UI, debug OpenMed WASM/HTTP compatibility, configure the AWS VPC/EC2 deployment, and draft documentation.
