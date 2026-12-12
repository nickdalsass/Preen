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

SYSTEM = (
    "Write a very short patient sheet from the scrubbed discharge note. "
    "Keep every [LABEL_n] placeholder exactly as written — never invent identifiers. "
    "Start with ## Summary. Do not echo the note or restate the task. "
    "Only these headings, in order:\n"
    "## Summary\n## Medications\n## Follow-up\n## Warning signs\n"
    "Hard limits: Summary = 1 short sentence. "
    "Each other section = at most 3 short bullets (or 'None noted'). "
    "No intro, no closing, no extra sections."
)

# Model sometimes echoes the user prompt; strip that preamble.
ECHO_RE = re.compile(
    r"^(?:re-?writ(?:e|ten|ing)|here(?:'s| is)|patient sheet)"
    r"[^\n]*scrubbed[^\n]*\n+",
    re.I,
)


def reject_raw_pii(text: str) -> None:
    if SSN_RE.search(text) or PHONE_RE.search(text):
        raise HTTPException(
            400, "scrubbed text still looks like it contains SSN or phone"
        )


def clean_output(text: str) -> str:
    out = text.strip()
    out = ECHO_RE.sub("", out, count=1).strip()
    # Drop a lone lead-in line that isn't a heading.
    lines = out.splitlines()
    if lines and not lines[0].lstrip().startswith("#"):
        if re.search(r"rewrite|scrubbed discharge|patient sheet", lines[0], re.I):
            out = "\n".join(lines[1:]).lstrip()
    return out.strip()


def call_vllm(scrubbed: str) -> str:
    base = os.environ.get("VLLM_BASE_URL", "http://vllm:8000/v1").rstrip("/")
    model = os.environ.get(
        "VLLM_MODEL", "HuggingFaceTB/SmolLM2-360M-Instruct"
    )
    body = json.dumps(
        {
            "model": model,
            "messages": [
                {"role": "system", "content": SYSTEM},
                {
                    "role": "user",
                    "content": "Discharge note:\n\n" + scrubbed,
                },
            ],
            "max_tokens": 220,
            "temperature": 0.1,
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
    cleaned = clean_output(text)
    if not cleaned:
        raise HTTPException(502, "vLLM returned empty output")
    return cleaned
