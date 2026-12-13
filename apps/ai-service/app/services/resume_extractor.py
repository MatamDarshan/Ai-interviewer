import io
import zipfile
import fitz  # PyMuPDF
from docx import Document

PDF_MIME = "application/pdf"
DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"

MAX_PDF_PAGES = 30
MAX_DOCX_UNCOMPRESSED_BYTES = 50 * 1024 * 1024
MAX_EXTRACTED_CHARS = 60000


class ResumeExtractionError(ValueError):
    """Raised when a resume document cannot be safely extracted."""


def extract_pdf_text(content_bytes: bytes) -> str:
    try:
        doc = fitz.open(stream=content_bytes, filetype="pdf")
    except Exception as exc:
        raise ResumeExtractionError(f"Failed to open PDF: {exc}") from exc

    try:
        if doc.is_encrypted:
            raise ResumeExtractionError("Encrypted/password-protected PDFs are not supported")
        if doc.page_count == 0:
            raise ResumeExtractionError("PDF contains zero pages")
        if doc.page_count > MAX_PDF_PAGES:
            raise ResumeExtractionError(f"PDF exceeds maximum page limit ({MAX_PDF_PAGES})")

        pages: list[str] = []
        for page in doc:
            text = page.get_text("text")
            if text and text.strip():
                pages.append(text.strip())
        combined = "\n\n".join(pages).strip()
        if not combined:
            raise ResumeExtractionError("PDF contains no extractable text")
        return combined[:MAX_EXTRACTED_CHARS]
    finally:
        doc.close()


def extract_docx_text(content_bytes: bytes) -> str:
    buf = io.BytesIO(content_bytes)
    try:
        with zipfile.ZipFile(buf, "r") as zf:
            total_size = sum(info.file_size for info in zf.infolist())
            if total_size > MAX_DOCX_UNCOMPRESSED_BYTES:
                raise ResumeExtractionError("DOCX exceeds safe decompressed size limit")
    except zipfile.BadZipFile as exc:
        raise ResumeExtractionError("Invalid DOCX archive") from exc

    buf.seek(0)
    try:
        doc = Document(buf)
    except Exception as exc:
        raise ResumeExtractionError(f"Failed to parse DOCX document: {exc}") from exc

    parts: list[str] = []
    for para in doc.paragraphs:
        text = para.text.strip()
        if text:
            parts.append(text)

    for table in doc.tables:
        for row in table.rows:
            row_cells = [cell.text.strip() for cell in row.cells if cell.text.strip()]
            if row_cells:
                parts.append(" | ".join(row_cells))

    combined = "\n".join(parts).strip()
    if not combined:
        raise ResumeExtractionError("DOCX contains no extractable text")
    return combined[:MAX_EXTRACTED_CHARS]


def extract_resume_text(content_bytes: bytes, mime_type: str) -> str:
    if mime_type == PDF_MIME:
        return extract_pdf_text(content_bytes)
    if mime_type == DOCX_MIME:
        return extract_docx_text(content_bytes)
    raise ResumeExtractionError(f"Unsupported MIME type: {mime_type}")
