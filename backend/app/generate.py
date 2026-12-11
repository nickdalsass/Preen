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
    "You rewrite scrubbed hospital discharge notes into a short patient sheet. "
    "Keep every [LABEL_n] placeholder exactly as written — never invent real names, "
    "phones, emails, SSNs, or addresses. Use these headings only:\n"
    "## Summary\n## Medications\n## Follow-up\n## Warning signs\n"
    "Be concise. If a section has nothing useful, write 'None noted.'"
)


def reject_raw_pii(text: str) -> None:
    if SSN_RE.search(text) or PHONE_RE.search(text):
        raise HTTPException(
            400, "scrubbed text still looks like it contains SSN or phone"
        )


def call_vllm(scrubbed: str) -> str:
    base = os.environ.get("VLLM_BASE_URL", "http://vllm:8000/v1").rstrip("/")
    model = os.environ.get(
        "VLLM_MODEL", "HuggingFaceTB/SmolLM2-135M-Instruct"
    )
    body = json.dumps(
        {
            "model": model,
            "messages": [
                {"role": "system", "content": SYSTEM},
                {
                    "role": "user",
                    "content": "Rewrite this scrubbed discharge note:\n\n" + scrubbed,
                },
            ],
            "max_tokens": 512,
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
    return text.strip()
