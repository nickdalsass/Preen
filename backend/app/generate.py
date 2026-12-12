import json
import os
import re
import urllib.error
import urllib.request

from fastapi import HTTPException

# Second-layer check: server rejects obvious leftovers; not proof of scrubbing.
SSN_RE = re.compile(r"\b\d{3}-\d{2}-\d{4}\b")
PHONE_RE = re.compile(
    r"(?:\+?1[-.\s]?)?(?:\(\d{3}\)|\d{3})[-.\s]?\d{3}[-.\s]?\d{4}\b"
)

# Short prompt — SmolLM2-360M often echoes the last system line; keep rules early.
SYSTEM = (
    "Fill a patient sheet from a scrubbed discharge note. "
    "Keep [LABEL_n] tokens. Copy facts only; never invent. "
    "Reply with markdown sections ## Summary, ## Medications, "
    "## Follow-up, and ## Warning signs."
)

ALLOWED = ("Summary", "Medications", "Follow-up", "Warning signs")

# Small models often emit "Summary:" / "Plan" instead of "## Summary".
_SECTION = (
    r"Summary|Medications(?:\s+at\s+discharge|\s+discussed)?|"
    r"Follow[\s-]?up|Warning\s+signs|Return\s+precautions|"
    r"Emergency(?:\s+instructions)?|Plan|Instructions"
)
EMPTYISH_RE = re.compile(
    r"(?i)^(none\s+noted\.?|not\s+noted\.?|n/?a|not\s+applicable\.?|—|-|–)?\s*$"
)
HEADING_RE = re.compile(rf"^(?:#{{1,6}}\s+)?({_SECTION})\s*:?\s*$", re.I)
CLINICAL_RE = re.compile(
    r"(?im)^(What happened|History of present|Chief complaint|"
    r"Hospital course|Exam and course|Clinical course|Plan\b|"
    r"Medications|Follow-up|Return precautions|Emergency|"
    r"Instructions)\b"
)

# Model sometimes echoes the user/system prompt; strip that preamble.
ECHO_RE = re.compile(
    r"^(?:re-?writ(?:e|ten|ing)|here(?:'s| is)|patient sheet|"
    r"##\s*Summary\s*,\s*then\b)"
    r"[^\n]*\n+",
    re.I,
)
META_LINE_RE = re.compile(
    r"(?im)^(?:#{1,6}\s*)?(?:hard\s+limits\b.*|"
    r"summary\s*=\s*.*|"
    r"other sections\s*=\s*.*|"
    r"each other section\b.*|"
    r"at most 3 short bullets\b.*|"
    r"no intro,?\s*no closing\b.*|"
    r"never invent(?:\s+identifiers)?\b.*|"
    r"never repeat these instructions\b.*|"
    r"output only these four headings\b.*|"
    r"reply with markdown sections\b.*|"
    r"fill a patient sheet\b.*|"
    r"keep \[label_n\]\b.*|"
    r"keep every \[label_n\]\b.*)\s*$"
)
META_BLOCK_RE = re.compile(
    r"(?is)(?:^|\n)#{1,6}\s*hard\s+limits\b.*?(?=\n#{1,6}\s|\Z)"
)


def reject_raw_pii(text: str) -> None:
    if SSN_RE.search(text) or PHONE_RE.search(text):
        raise HTTPException(
            400, "scrubbed text still looks like it contains SSN or phone"
        )


def _norm_heading(title: str) -> str | None:
    t = re.sub(r"[^a-z]+", " ", title.lower()).strip()
    aliases = {
        "summary": "Summary",
        "medications": "Medications",
        "medications at discharge": "Medications",
        "medications discussed": "Medications",
        "plan": "Medications",
        "follow up": "Follow-up",
        "followup": "Follow-up",
        "warning signs": "Warning signs",
        "return precautions": "Warning signs",
        "emergency": "Warning signs",
        "emergency instructions": "Warning signs",
        "instructions": "Follow-up",
    }
    if t in aliases:
        return aliases[t]
    for allowed in ALLOWED:
        if t == allowed.lower() or t.startswith(allowed.lower()):
            return allowed
    return None


_STOP_BODY_RE = re.compile(
    r"(?i)^(electronically\s+)?signed\b|^identifiers\b|^disposition\b|"
    r"^documented address\b|^patient phone\b"
)


def extract_sections(text: str) -> dict[str, str]:
    """Pull bodies for the four allowed headings (first wins)."""
    found: dict[str, str] = {}
    lines = text.splitlines()
    i = 0
    while i < len(lines):
        m = HEADING_RE.match(lines[i])
        if not m:
            i += 1
            continue
        key = _norm_heading(m.group(1))
        i += 1
        body: list[str] = []
        while (
            i < len(lines)
            and not HEADING_RE.match(lines[i])
            and not _STOP_BODY_RE.match(lines[i].strip())
        ):
            body.append(lines[i])
            i += 1
        if key and key not in found:
            found[key] = "\n".join(body).strip()
    return found


def _looks_like_demographics(body: str) -> bool:
    hits = sum(
        1
        for k in ("Sex:", "Date of Birth:", "MRN:", "Member ID:", "Home address:")
        if k in body
    )
    return hits >= 2


def merge_sheet(model_text: str, scrubbed: str) -> str:
    """Keep model sections; fill empty/noisy ones from an extractive note fallback."""
    model_sec = extract_sections(model_text)
    fallback = extract_sections(sheet_from_note(scrubbed))
    merged: dict[str, str] = {}
    for title in ALLOWED:
        body = (model_sec.get(title) or "").strip()
        fb = (fallback.get(title) or "").strip()
        truncated = bool(
            fb and body and len(fb) > len(body) + 8 and fb.startswith(body.rstrip("…"))
        )
        if (
            not body
            or EMPTYISH_RE.match(body)
            or truncated
            or (title == "Summary" and _looks_like_demographics(body) and fb)
        ):
            body = fb or body
        merged[title] = body
    return fill_sheet(merged)


def fill_sheet(sections: dict[str, str]) -> str:
    parts: list[str] = []
    for title in ALLOWED:
        body = sections.get(title, "").strip()
        body = re.sub(r"(?i)\bnone noted\b", "Not noted", body)
        if not body or EMPTYISH_RE.match(body):
            body = "Not noted."
        parts.append(f"## {title}\n{body}")
    return "\n\n".join(parts)


def clean_output(text: str) -> str:
    out = text.strip()
    out = ECHO_RE.sub("", out, count=1).strip()
    out = META_BLOCK_RE.sub("\n", out)
    lines = out.splitlines()
    if lines and not lines[0].lstrip().startswith("#"):
        if re.search(
            r"rewrite|scrubbed discharge|patient sheet|hard limits|four headings",
            lines[0],
            re.I,
        ):
            lines = lines[1:]
    lines = [ln for ln in lines if not META_LINE_RE.match(ln)]
    # Drop a leading "# Summary, then ## Medications..." style instruction leak.
    if lines and re.search(r"summary\s*,\s*then", lines[0], re.I):
        lines = lines[1:]
    joined = "\n".join(lines).strip()
    # User prompt ends with "## Summary\n"; model often continues without repeating it.
    if joined:
        first = joined.splitlines()[0]
        if not HEADING_RE.match(first):
            joined = "## Summary\n" + joined
    sections = extract_sections(joined)
    return fill_sheet(sections)


def sheet_from_note(scrubbed: str) -> str:
    """Extractive fallback when the small model echoes instructions."""
    note = scrubbed.strip()
    sections = extract_sections(note)
    # Notes use plain headings; also try clinical blocks by name.
    if "Summary" not in sections:
        m = re.search(
            r"(?is)(?:What happened|History of present illness|Chief complaint|"
            r"Course|Hospital course|Exam and course)\s*\n(.+?)(?=\n(?:Plan|Medications|"
            r"Follow-up|Instructions|Emergency|Return precautions|Work note|Signed)\b|\Z)",
            note,
        )
        if m:
            summary = re.sub(r"\s+", " ", m.group(1)).strip()
            if len(summary) > 280:
                summary = summary[:277].rsplit(" ", 1)[0] + "…"
            sections["Summary"] = summary
    if "Medications" not in sections:
        m = re.search(
            r"(?is)(?:^|\n)(?:Plan|Medications(?:\s+at\s+discharge|\s+discussed)?)\s*\n"
            r"(.+?)(?=\n(?:Follow-up|Return precautions|Emergency|Work note|Instructions|"
            r"Signed|Clinician)\b|\Z)",
            note,
        )
        if m:
            sections["Medications"] = m.group(1).strip()
    if "Follow-up" not in sections:
        m = re.search(
            r"(?is)(?:^|\n)(?:Follow-up|Instructions)\s*\n"
            r"(.+?)(?=\n(?:Return precautions|Emergency|Work note|Medications|"
            r"Signed|Clinician|Identifiers)\b|\Z)",
            note,
        )
        if m:
            sections["Follow-up"] = m.group(1).strip()
    if "Warning signs" not in sections:
        m = re.search(
            r"(?is)(?:^|\n)(?:Emergency(?:\s+instructions)?|Return precautions|"
            r"Warning signs)\s*\n(.+?)(?=\n(?:Signed|Clinician|Identifiers|Electronically|"
            r"Work note|Disposition)\b|\Z)",
            note,
        )
        if m:
            sections["Warning signs"] = m.group(1).strip()
    return fill_sheet(sections)


# Local CPU vLLM context window (must match --max-model-len).
MAX_CTX = int(os.environ.get("VLLM_MAX_MODEL_LEN", "2048"))
MAX_OUT = 280
_TEMPLATE = 96
_NOTE_CHAR_CAP = 2800
_USER_PREFIX = "Discharge note:\n\n"
_USER_SUFFIX = (
    "\n\nPatient sheet:\n"
    "## Summary\n"
)


def _approx_tokens(text: str) -> int:
    # Mild over-estimate; 2048 ctx gives more room than the old //2 hammer.
    return max(1, (len(text) + 2) // 3)


def prefer_clinical(scrubbed: str, limit: int) -> str:
    """Keep a short header plus clinical Plan/Meds/Follow-up body."""
    if len(scrubbed) <= limit:
        return scrubbed
    m = CLINICAL_RE.search(scrubbed)
    if not m:
        cut = scrubbed[:limit]
        nl = cut.rfind("\n")
        if nl >= (limit * 3) // 4:
            cut = cut[:nl]
        return cut.rstrip() + "\n…"

    head = scrubbed[: min(320, m.start())]
    if "\n" in head:
        head = head.rsplit("\n", 1)[0]
    rest = scrubbed[m.start() :]
    room = limit - len(head) - 6
    if room < 200:
        return scrubbed[:limit].rstrip() + "\n…"
    if len(rest) <= room:
        return head + "\n\n" + rest

    # Keep clinical start (for Summary) and tail (Plan / meds / follow-up).
    head_body = room // 2
    tail_body = room - head_body
    start = rest[:head_body]
    if "\n" in start:
        start = start.rsplit("\n", 1)[0]
    end = rest[-tail_body:]
    if "\n" in end:
        end = end.split("\n", 1)[-1]
    return head + "\n\n" + start + "\n…\n" + end


def clip_scrubbed(scrubbed: str, out_tokens: int) -> str:
    """Keep system+user+output inside MAX_CTX."""
    prompt_cap = MAX_CTX - out_tokens - _TEMPLATE
    fixed = (
        _approx_tokens(SYSTEM)
        + _approx_tokens(_USER_PREFIX)
        + _approx_tokens(_USER_SUFFIX)
    )
    budget_chars = max(400, (prompt_cap - fixed) * 3)
    return prefer_clinical(scrubbed, min(_NOTE_CHAR_CAP, budget_chars))


def _user_content(note: str) -> str:
    return _USER_PREFIX + note + _USER_SUFFIX


def call_vllm(scrubbed: str) -> str:
    base = os.environ.get("VLLM_BASE_URL", "http://vllm:8000/v1").rstrip("/")
    model = os.environ.get(
        "VLLM_MODEL", "HuggingFaceTB/SmolLM2-360M-Instruct"
    )
    note = clip_scrubbed(scrubbed, MAX_OUT)
    est_prompt = _approx_tokens(SYSTEM) + _approx_tokens(_user_content(note)) + _TEMPLATE
    max_out = max(96, min(MAX_OUT, MAX_CTX - est_prompt))
    note = clip_scrubbed(scrubbed, max_out)
    est_prompt = _approx_tokens(SYSTEM) + _approx_tokens(_user_content(note)) + _TEMPLATE
    max_out = max(96, min(MAX_OUT, MAX_CTX - est_prompt))
    body = json.dumps(
        {
            "model": model,
            "messages": [
                {"role": "system", "content": SYSTEM},
                {"role": "user", "content": _user_content(note)},
            ],
            "max_tokens": max_out,
            "temperature": 0.2,
        }
    ).encode()
    req = urllib.request.Request(
        f"{base}/chat/completions",
        data=body,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            data = json.loads(resp.read().decode())
    except urllib.error.HTTPError as e:
        detail = e.read().decode(errors="replace")[:300]
        raise HTTPException(502, f"vLLM error: {detail}") from e
    except urllib.error.URLError as e:
        raise HTTPException(503, f"vLLM unavailable: {e.reason}") from e

    try:
        text = data["choices"][0]["message"]["content"]
    except (KeyError, IndexError, TypeError) as e:
        raise HTTPException(502, "vLLM returned an unexpected response") from e
    if not isinstance(text, str) or not text.strip():
        raise HTTPException(502, "vLLM returned empty output")
    cleaned = merge_sheet(clean_output(text), note)
    sections = extract_sections(cleaned)
    useful = sum(
        1
        for t in ALLOWED
        if sections.get(t) and not EMPTYISH_RE.match(sections[t])
    )
    if useful == 0:
        raise HTTPException(
            502,
            "model returned an empty patient sheet; try Generate again",
        )
    return cleaned
