# Preen

This project was inspired by some work I saw done this summer involving scrubbing sensitive health data. The way we did this was by sending the images directly to an (Anthropic) model which scrubbed patient data out of the images. I thought I would attempt a different approach at a smaller scale by utilizing a local model running in the client's *browser* to scrape *sensitive* (obviously mock) data from a plain text file. 

This is a prototype of what is possible for simpler tasks to avoid this extra step of API billing and utilize the client's compute. The main ideas will be the same, just one level of abstraction below what it would look like in practice.

## problem

A healthcare worker at a small clinic who has to explain paperwork (discharge instructions or a visit summary) to a patient who is not going to read three pages of medical language.

The easy way to simplify a document is to paste it into a third-party AI tool, but that means handing said third party the patient's sensitive information. Most small clinics don't have a good answer for that, so the document just goes unexplained (or poorly brushed over).

Solution: The identifying details are found and replaced with placeholders in the browser (client-side), the user checks the result, and only the scrubbed text is sent to the server (which hosts what would be equivalent to our "inference model"). This will just be a small language model on a private server which will rewrite it into sections a patient can use. The placeholders are swapped back on the user's own device.

## example

The user drops this text file (AI slop mock data that would actually be worth condensing):

```
MERCY GENERAL HOSPITAL - DISCHARGE INSTRUCTIONS

Patient: Nicholas Dalsass    DOB: 10/20/2005    MRN: 4471920
Admitted: 12/03/2026    Discharged: 12/05/2026
Attending: Dr. Priya Chen    Discharge nurse: Karen Whitfield, RN
Address on file: 218 Maple Ridge Court, Apt 4B, Silver Spring, MD 20910
Phone: (301) 555-0147    Email: n.dalsass@examplemail.com
Insurance ID: HLX-882-91045    Emergency contact: Grace Dalsass (mother), 301-555-0192

REASON FOR ADMISSION
Mr. Dalsass came to the emergency department on December 3 with pain in the lower
right side of his belly, nausea, and a low fever. Tests showed appendicitis. The
appendix was removed with a laparoscopic operation on 12/03. He recovered well and
is going home today.

MEDICATIONS
1. Amoxicillin-clavulanate 875/125 mg, one tablet by mouth twice daily with food for
   5 more days. Finish every dose even if you feel fine.
2. Acetaminophen (Tylenol) 650 mg every 6 hours as needed for pain, no more than
   3,000 mg a day. Many cold and flu products also contain acetaminophen, so check
   labels before taking anything else.
3. Ibuprofen 400 mg every 8 hours with food for up to 5 days. Stop it and call us if
   you have stomach pain or black stools.
4. Docusate 100 mg twice daily while you are taking pain medicine, to prevent
   constipation.
Do not drink alcohol while taking these medicines.

FOLLOW-UP
- Surgery clinic: Dr. Chen at the Mercy Surgical Clinic on 12/19/2026 at 9:30 AM. Call
  (301) 555-0110 to reschedule.
- Primary care: Dr. Samuel Abara within 7 days if you still have a fever or poor
  appetite. Bring this sheet and your pill bottles.
- Work or school note available on request at the front desk.

WOUND CARE
There are three small cuts on the belly, closed with glue. Keep them clean and dry
for 2 days, then you may shower and pat dry. Do not soak in a bath or pool for 2
weeks. Do not scrub the glue off. It will peel on its own in 1 to 2 weeks.

DIET AND ACTIVITY
Start with light foods and add more as you feel ready. Drink plenty of water. Walk 10
to 15 minutes several times a day. No lifting more than 10 pounds until 12/19. No
driving while taking pain medicine or until you can turn comfortably without pain.
Return to school or work once cleared at the 12/19 visit.

CALL 911 OR RETURN TO THE ED RIGHT AWAY FOR
- Severe belly pain that is getting worse
- Fever above 101 F with chills, or repeated vomiting
- Trouble breathing, fainting, or chest pain

CALL THE CLINIC THE SAME DAY FOR
- Redness, swelling, or pus at any of the cuts
- No bowel movement for 3 days, or a rash after starting a new medicine
- Pain that is not helped by the medicines above

Questions after discharge? Nurse line: 1-800-555-0138 (24 hours).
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

The server only ever receives placeholders, so a database leak or a compromised log file does not expose the original identifiers. The cost is that the server cannot verify that a client actually scrubbed anything. A modified client could send raw text, so the scrubber protects honest users and is not an access-control boundary. As a second layer the server rejects input that matches obvious SSN or phone patterns. I'll have to think more about this.

**If many requests arrived at once:** I'll likely just have vLLM limit throughput first, since it's CPU-bound on a small instance and handles one batch of generation at a time while the app and database wait.

## limitations

A 360M-parameter model is still small. It follows a fixed format reasonably well but can drop or invent details, so the output is a draft that a person has to read before relying on it.
Regex and NER miss things, especially unusual names and loosely formatted dates. That is why there is a review step.
Where the placeholder mapping is kept (browser only, so it does not follow the user to another device) is a deliberate trade-off.
