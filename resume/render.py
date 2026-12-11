"""ATS-safe rendering of a StructuredResume (shared/resume.schema.json) to HTML, PDF and DOCX.

All three renderers walk the same neutral block list from :func:`blocks`, so section order and
content are identical everywhere: single column, standard headings, no tables/columns/images.
"""

from __future__ import annotations

import html
import io
import unicodedata
from dataclasses import dataclass

SECTIONS = (
    ("summary", "SUMMARY"),
    ("skills", "SKILLS"),
    ("experience", "EXPERIENCE"),
    ("projects", "PROJECTS"),
    ("education", "EDUCATION"),
    ("certifications", "CERTIFICATIONS"),
)

# Characters outside latin-1 that core PDF fonts cannot show, mapped to plain ASCII.
_ASCII_MAP = {
    "‐": "-", "‑": "-", "‒": "-", "–": "-", "—": "-", "―": "-",
    "−": "-", "‘": "'", "’": "'", "‚": "'", "‛": "'", "′": "'",
    "“": '"', "”": '"', "„": '"', "″": '"', "•": "-", "‣": "-",
    "▪": "-", "●": "-", "⁃": "-", "·": "-", "…": "...", " ": " ",
    " ": " ", " ": " ", " ": " ", " ": " ", " ": " ", "​": "",
    "‌": "", "‍": "", "﻿": "", "™": "(TM)", "€": "EUR", "₹": "INR",
    "→": "->", "←": "<-", "≤": "<=", "≥": ">=", "×": "x",
    # Letters with no NFKD decomposition.
    "Ł": "L", "ł": "l", "Đ": "D", "đ": "d", "ı": "i", "Œ": "OE", "œ": "oe",
}


@dataclass(frozen=True)
class Block:
    """kind: heading | para | entry | sub | bullet."""

    kind: str
    text: str


def _s(value) -> str:
    """Collapse whitespace and drop control characters (invalid in DOCX XML / PDF text)."""
    text = " ".join(str(value or "").split())
    return "".join(c for c in text if ord(c) >= 32 and not 0x7F <= ord(c) <= 0x9F)


def _list(value) -> list:
    return [v for v in (value or []) if v]


def header_lines(resume: dict) -> tuple[str, str, str]:
    """(name, headline, contact line)."""
    contact = resume.get("contact") or {}
    parts = [_s(contact.get(k)) for k in ("email", "phone", "location")]
    parts += [_s(link) for link in _list(contact.get("links"))]
    return _s(resume.get("name")), _s(resume.get("headline")), " | ".join(p for p in parts if p)


def _date_range(start, end) -> str:
    start, end = _s(start), _s(end)
    return f"{start} - {end or 'Present'}" if start else end


def _experience(items: list) -> list[Block]:
    out: list[Block] = []
    for job in items:
        title = " - ".join(p for p in (_s(job.get("title")), _s(job.get("company"))) if p)
        out.append(Block("entry", title))
        sub = " | ".join(p for p in (_date_range(job.get("start"), job.get("end")), _s(job.get("location"))) if p)
        if sub:
            out.append(Block("sub", sub))
        out += [Block("bullet", _s(b)) for b in _list(job.get("bullets"))]
    return out


def _projects(items: list) -> list[Block]:
    out: list[Block] = []
    for proj in items:
        out.append(Block("entry", _s(proj.get("name"))))
        tech = ", ".join(_s(t) for t in _list(proj.get("tech")))
        if tech:
            out.append(Block("sub", f"Tech: {tech}"))
        out += [Block("bullet", _s(b)) for b in _list(proj.get("bullets"))]
    return out


def _education(items: list) -> list[Block]:
    out: list[Block] = []
    for edu in items:
        out.append(Block("entry", " - ".join(p for p in (_s(edu.get("degree")), _s(edu.get("institution"))) if p)))
        sub = " | ".join(p for p in (_s(edu.get("year")), _s(edu.get("grade"))) if p)
        if sub:
            out.append(Block("sub", sub))
    return out


def _section_body(key: str, value) -> list[Block]:
    if key == "summary":
        return [Block("para", _s(value))] if _s(value) else []
    if key == "skills":
        skills = ", ".join(_s(v) for v in _list(value))
        return [Block("para", skills)] if skills else []
    if key == "certifications":
        return [Block("bullet", _s(v)) for v in _list(value)]
    builder = {"experience": _experience, "projects": _projects, "education": _education}[key]
    return builder(_list(value))


def blocks(resume: dict) -> list[Block]:
    """Ordered body blocks (without the name/contact header). Empty sections are omitted."""
    out: list[Block] = []
    for key, heading in SECTIONS:
        body = _section_body(key, resume.get(key))
        if body:
            out.append(Block("heading", heading))
            out += body
    return out


# ---------------------------------------------------------------- HTML

_HTML_TAG = {"para": "p", "entry": "h3", "sub": "p class=\"sub\""}
_CSS = (
    "body{font-family:Arial,Helvetica,sans-serif;max-width:760px;margin:24px auto;color:#111;line-height:1.4}"
    "h1{margin:0;font-size:24px}h2{font-size:14px;border-bottom:1px solid #999;margin:18px 0 6px}"
    "h3{font-size:13px;margin:10px 0 2px}.sub{color:#444;margin:0 0 4px}ul{margin:2px 0 6px 18px;padding:0}"
)


def render_html(resume: dict) -> str:
    """Standalone, escaped, single-column HTML document."""
    name, headline, contact = header_lines(resume)
    e = html.escape
    parts = [f"<!DOCTYPE html><html lang=\"en\"><head><meta charset=\"utf-8\"><title>{e(name)}</title>",
             f"<style>{_CSS}</style></head><body>", f"<h1>{e(name)}</h1>"]
    parts += [f"<p>{e(line)}</p>" for line in (headline, contact) if line]
    in_list = False
    for b in blocks(resume):
        if b.kind != "bullet" and in_list:
            parts.append("</ul>")
            in_list = False
        if b.kind == "bullet":
            if not in_list:
                parts.append("<ul>")
                in_list = True
            parts.append(f"<li>{e(b.text)}</li>")
        elif b.kind == "heading":
            parts.append(f"<h2>{e(b.text)}</h2>")
        else:
            tag = _HTML_TAG[b.kind]
            parts.append(f"<{tag}>{e(b.text)}</{tag.split()[0]}>")
    if in_list:
        parts.append("</ul>")
    parts.append("</body></html>")
    return "\n".join(parts)


# ---------------------------------------------------------------- PDF (fpdf2, core Helvetica)


def pdf_safe(text: str) -> str:
    """Map text to latin-1 for core PDF fonts without garbling: typographic chars -> ASCII,
    accented letters outside latin-1 -> base letter, anything else -> '?'."""
    out = []
    for ch in str(text or ""):
        ch = _ASCII_MAP.get(ch, ch)
        try:
            ch.encode("latin-1")
            out.append(ch)
        except UnicodeEncodeError:
            base = "".join(c for c in unicodedata.normalize("NFKD", ch) if not unicodedata.combining(c))
            out.append(base if base and base.isascii() else "?")
    return "".join(c for c in "".join(out) if c in "\n\t" or ord(c) >= 32)


def _pdf_doc(title: str, author: str):
    from fpdf import FPDF

    pdf = FPDF(format="A4", unit="mm")
    pdf.set_margins(18, 16, 18)
    pdf.set_auto_page_break(auto=True, margin=16)
    pdf.set_title(pdf_safe(title))
    pdf.set_author(pdf_safe(author))
    pdf.set_creator("hunting resume renderer")
    pdf.add_page()
    return pdf


def _pdf_line(pdf, text: str, size: float, style: str = "", indent: float = 0, gap: float = 0) -> None:
    from fpdf.enums import XPos, YPos

    if gap:
        pdf.ln(gap)
    pdf.set_font("Helvetica", style, size)
    pdf.set_x(pdf.l_margin + indent)
    pdf.multi_cell(pdf.epw - indent, size * 0.5, pdf_safe(text), new_x=XPos.LMARGIN, new_y=YPos.NEXT)


def _pdf_header(pdf, resume: dict) -> None:
    name, headline, contact = header_lines(resume)
    _pdf_line(pdf, name, 18, "B")
    if headline:
        _pdf_line(pdf, headline, 11, gap=1)
    if contact:
        _pdf_line(pdf, contact, 9.5, gap=1)


_PDF_STYLE = {"para": (10, "", 0, 0.5), "entry": (10.5, "B", 0, 2), "sub": (9.5, "I", 0, 0), "bullet": (10, "", 4, 0.5)}


def _pdf_block(pdf, b: Block) -> None:
    if b.kind == "heading":
        _pdf_line(pdf, b.text, 11.5, "B", gap=4)
        y = pdf.get_y() + 0.5
        pdf.line(pdf.l_margin, y, pdf.w - pdf.r_margin, y)
        pdf.ln(1.5)
        return
    size, style, indent, gap = _PDF_STYLE[b.kind]
    _pdf_line(pdf, f"- {b.text}" if b.kind == "bullet" else b.text, size, style, indent, gap)


def render_pdf(resume: dict) -> bytes:
    name = header_lines(resume)[0]
    pdf = _pdf_doc(f"{name} - Resume", name)
    _pdf_header(pdf, resume)
    for b in blocks(resume):
        _pdf_block(pdf, b)
    return bytes(pdf.output())


def cover_letter_paragraphs(text: str) -> list[str]:
    text = str(text or "").replace("\r\n", "\n")
    paras = ["\n".join(_s(line) for line in p.splitlines() if _s(line)) for p in text.split("\n\n")]
    return [p for p in paras if p]


def render_cover_letter_pdf(text: str, resume: dict) -> bytes:
    name = header_lines(resume)[0]
    pdf = _pdf_doc(f"{name} - Cover letter", name)
    _pdf_header(pdf, resume)
    pdf.ln(4)
    for para in cover_letter_paragraphs(text):
        _pdf_line(pdf, para, 10.5, gap=3)
    return bytes(pdf.output())


# ---------------------------------------------------------------- DOCX (python-docx)


def _docx_block(doc, b: Block) -> None:
    from docx.shared import Pt

    if b.kind == "heading":
        doc.add_heading(b.text, level=1)
    elif b.kind == "bullet":
        doc.add_paragraph(b.text, style="List Bullet")
    else:
        para = doc.add_paragraph()
        run = para.add_run(b.text)
        run.bold = b.kind == "entry"
        run.italic = b.kind == "sub"
        para.paragraph_format.space_after = Pt(2)


def render_docx(resume: dict) -> bytes:
    from docx import Document
    from docx.shared import Mm

    name, headline, contact = header_lines(resume)
    doc = Document()
    for section in doc.sections:
        section.left_margin = section.right_margin = Mm(18)
        section.top_margin = section.bottom_margin = Mm(16)
    doc.core_properties.title = f"{name} - Resume"
    doc.core_properties.author = name
    doc.add_heading(name, level=0)
    for line in (headline, contact):
        if line:
            doc.add_paragraph(line)
    for b in blocks(resume):
        _docx_block(doc, b)
    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()
