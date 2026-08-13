import hashlib
import json
import logging
import os
import re
import secrets
import tempfile
import time
from pathlib import Path
from statistics import fmean
from typing import Any

from fastapi import FastAPI, File, Header, HTTPException, UploadFile
from pymupdf import open as open_pdf
from paddleocr import PaddleOCR

from app.runtime import OcrExecutionCoordinator

app = FastAPI(title="PACEC PaddleOCR", docs_url=None, redoc_url=None)


def secret_environment(name: str) -> str:
    value = os.getenv(name, "")
    if value:
        return value
    path = os.getenv(f"{name}_FILE", "")
    return Path(path).read_text(encoding="utf-8").rstrip("\r\n") if path else ""

MAX_SIZE_BYTES = int(os.getenv("OCR_MAX_SIZE_BYTES", "10485760"))
MAX_PDF_PAGES = int(os.getenv("OCR_MAX_PDF_PAGES", "10"))
API_TOKEN = secret_environment("PADDLEOCR_API_TOKEN")
LANGUAGE = os.getenv("PADDLEOCR_LANGUAGE", "pt")
DEVICE = os.getenv("PADDLEOCR_DEVICE", "cpu")
SUPPORTED_TYPES = {
    "image/jpeg",
    "image/png",
    "image/webp",
    "application/pdf",
}

logger = logging.getLogger("uvicorn.error")
execution = OcrExecutionCoordinator()
EXTENSIONS = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
    "application/pdf": ".pdf",
}

ocr = PaddleOCR(
    lang=LANGUAGE,
    device=DEVICE,
    use_doc_orientation_classify=False,
    use_doc_unwarping=False,
    use_textline_orientation=False,
)


def require_token(authorization: str | None) -> None:
    expected = f"Bearer {API_TOKEN}"
    if not API_TOKEN or not authorization or not secrets.compare_digest(authorization, expected):
        raise HTTPException(status_code=401, detail="Unauthorized")


def result_value(result: Any) -> Any:
    value = getattr(result, "json", result)
    value = value() if callable(value) else value
    if isinstance(value, str):
        return json.loads(value)
    return value


def walk(value: Any, texts: list[str], scores: list[float]) -> None:
    if isinstance(value, dict):
        for key, child in value.items():
            if key in {"rec_texts", "texts"} and isinstance(child, list):
                texts.extend(item.strip() for item in child if isinstance(item, str) and item.strip())
            elif key in {"rec_scores", "scores"} and isinstance(child, list):
                scores.extend(float(item) for item in child if isinstance(item, (int, float)))
            else:
                walk(child, texts, scores)
    elif isinstance(value, list):
        for child in value:
            walk(child, texts, scores)


def candidates(text: str) -> dict[str, Any]:
    cpf = re.findall(r"\b\d{3}[.\s]?\d{3}[.\s]?\d{3}-?\d{2}\b", text)
    cnpj = re.findall(r"\b\d{2}[.\s]?\d{3}[.\s]?\d{3}/?\d{4}-?\d{2}\b", text)
    dates = re.findall(r"\b\d{2}[/-]\d{2}[/-]\d{2,4}\b", text)
    return {
        "cpfCandidates": list(dict.fromkeys(cpf)),
        "cnpjCandidates": list(dict.fromkeys(cnpj)),
        "dateCandidates": list(dict.fromkeys(dates)),
        "requiresHumanReview": True,
    }


def validate_content(content: bytes, content_type: str) -> None:
    signatures = {
        "image/jpeg": (b"\xff\xd8\xff",),
        "image/png": (b"\x89PNG\r\n\x1a\n",),
        "image/webp": (b"RIFF",),
        "application/pdf": (b"%PDF-",),
    }
    if not any(content.startswith(signature) for signature in signatures[content_type]):
        raise HTTPException(status_code=415, detail="Invalid document content")
    if content_type == "image/webp" and content[8:12] != b"WEBP":
        raise HTTPException(status_code=415, detail="Invalid document content")


def validate_pdf_pages(path: Path) -> None:
    try:
        with open_pdf(path) as document:
            if document.page_count > MAX_PDF_PAGES:
                raise HTTPException(status_code=413, detail="PDF has too many pages")
    except HTTPException:
        raise
    except Exception as error:
        raise HTTPException(status_code=415, detail="Invalid PDF document") from error


def log_event(event: str, **fields: Any) -> None:
    logger.info(json.dumps({"event": event, **fields}, separators=(",", ":")))


def extract_document(content: bytes, content_type: str) -> dict[str, Any]:
    suffix = EXTENSIONS[content_type]
    with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as temporary:
        temporary.write(content)
        path = Path(temporary.name)
    try:
        if content_type == "application/pdf":
            validate_pdf_pages(path)
        texts: list[str] = []
        scores: list[float] = []
        results = ocr.predict(str(path))
        pages = 0
        for result in results:
            pages += 1
            walk(result_value(result), texts, scores)
        text = "\n".join(dict.fromkeys(texts))
        return {
            "provider": "paddleocr",
            "text": text,
            "confidence": round(fmean(scores), 4) if scores else None,
            "pages": pages or 1,
            "fields": candidates(text),
        }
    finally:
        path.unlink(missing_ok=True)


@app.get("/health")
def health() -> dict[str, str | int]:
    return {
        "status": "ok",
        "provider": "paddleocr",
        "active": execution.active,
        "queued": execution.queued,
    }


@app.post("/v1/ocr")
async def process(
    file: UploadFile = File(...),
    authorization: str | None = Header(default=None),
    x_ocr_request_id: str | None = Header(default=None),
) -> dict[str, Any]:
    require_token(authorization)
    if file.content_type not in SUPPORTED_TYPES:
        raise HTTPException(status_code=415, detail="Unsupported document type")
    content = await file.read(MAX_SIZE_BYTES + 1)
    if not content or len(content) > MAX_SIZE_BYTES:
        raise HTTPException(status_code=413, detail="Invalid or oversized document")
    validate_content(content, file.content_type)
    content_hash = hashlib.sha256(content).hexdigest()
    request_id = (
        x_ocr_request_id
        if x_ocr_request_id and re.fullmatch(r"[A-Za-z0-9:_-]{1,200}", x_ocr_request_id)
        else content_hash
    )
    started_at = time.monotonic()
    log_event(
        "ocr.request.received",
        requestId=request_id,
        contentType=file.content_type,
        sizeBytes=len(content),
        active=execution.active,
        queued=execution.queued,
    )
    try:
        result, deduplicated = await execution.execute(
            request_id,
            lambda: extract_document(content, file.content_type),
        )
        log_event(
            "ocr.request.completed",
            requestId=request_id,
            durationMs=round((time.monotonic() - started_at) * 1000),
            pages=result["pages"],
            confidence=result["confidence"],
            textLength=len(result["text"]),
            deduplicated=deduplicated,
        )
        return result
    except HTTPException:
        raise
    except Exception as error:
        log_event(
            "ocr.request.failed",
            requestId=request_id,
            durationMs=round((time.monotonic() - started_at) * 1000),
            errorType=type(error).__name__,
        )
        raise
