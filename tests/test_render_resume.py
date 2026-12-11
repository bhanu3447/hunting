"""ATS readability of rendered resumes: text extraction (pypdf), reading order, DOCX parity, HTML escaping."""

import copy
import io
import json
import re
from pathlib import Path

import pytest
from docx import Document
from pypdf import PdfReader

from resume.render import (
    SECTIONS,
    pdf_safe,
    render_cover_letter_pdf,
    render_docx,
    render_html,
    render_pdf,
)

FIXTURE = Path(__file__).parent / "fixtures" / "resume_render_sample.json"
HEADINGS = [h for _, h in SECTIONS]


@pytest.fixture()
def resume() -> dict:
    return json.loads(FIXTURE.read_text(encoding="utf-8"))


def pdf_text(data: bytes) -> str:
    return "\n".join(page.extract_text() for page in PdfReader(io.BytesIO(data)).pages)


def flat(text: str) -> str:
    return " ".join(text.split())


def test_pdf_is_valid_and_has_metadata(resume):
    data = render_pdf(resume)
    assert data.startswith(b"%PDF")
    meta = PdfReader(io.BytesIO(data)).metadata
    assert meta.title == "Alex Demo - Resume"
    assert meta.author == "Alex Demo"


def test_pdf_headings_in_reading_order(resume):
    lines = [ln.strip() for ln in pdf_text(render_pdf(resume)).splitlines()]
    assert lines[0] == "Alex Demo"
    positions = [lines.index(h) for h in HEADINGS]  # each heading is its own extracted line
    assert positions == sorted(positions)


def test_pdf_contains_every_skill_and_contact(resume):
    text = flat(pdf_text(render_pdf(resume)))
    for skill in resume["skills"]:
        assert re.search(r"(?<![A-Za-z])" + re.escape(skill) + r"(?![A-Za-z])", text), skill
    assert "alex.demo@example.com" in text
    assert "https://github.com/alex-demo-example" in text


def test_pdf_bullets_in_order_and_single_column(resume):
    text = flat(pdf_text(render_pdf(resume)))
    expected = []
    for job in resume["experience"]:
        expected.append(f"{job['title']} - {job['company']}")
        expected += [pdf_safe(b) for b in job["bullets"]]
    cursor = 0
    for item in expected:
        # Every bullet appears contiguously (no interleaving from a second column) and in order.
        pos = text.find(pdf_safe(item), cursor)
        assert pos >= cursor, f"missing or out of order: {item!r}"
        cursor = pos + len(item)


def test_pdf_lines_are_not_interleaved(resume):
    lines = [ln.strip() for ln in pdf_text(render_pdf(resume)).splitlines() if ln.strip()]
    section_of = {}
    current = "HEADER"
    for ln in lines:
        current = ln if ln in HEADINGS else current
        section_of.setdefault(current, []).append(ln)
    # Skills appear only under SKILLS, education only under EDUCATION: a 2-column layout would mix them.
    assert any("Spring Boot, Microservices" in ln for ln in section_of["SKILLS"])
    assert any("Demo Institute of Technology" in ln for ln in section_of["EDUCATION"])
    assert not any("Demo Institute" in ln for ln in section_of["EXPERIENCE"])


def test_pdf_has_no_garbled_characters(resume):
    text = pdf_text(render_pdf(resume))
    assert "�" not in text and "?" not in text.replace("https://", "")
    assert not re.search(r"[\x00-\x08\x0b-\x1f\x7f-\x9f]", text)
    # Typographic characters were mapped, accented latin-1 letters kept.
    assert "microservices - REST APIs" in flat(text)
    assert "Kafka 'event' pipelines" in flat(text)
    assert "events -> alerts" in flat(text)
    assert "Café Queue Tracker" in text


def test_pdf_safe_maps_non_latin1():
    assert pdf_safe("a—b “q” • x… Łódź") == 'a-b "q" - x... Lódz'  # ó is latin-1 (kept)
    assert pdf_safe("中") == "?"
    assert pdf_safe("bad\x00ctl") == "badctl"


def test_pdf_handles_missing_optional_sections():
    minimal = {"name": "Alex Demo", "contact": {}, "summary": "Java developer.", "skills": ["Java"],
               "experience": [{"company": "Example", "title": "Dev", "start": "2023-01", "bullets": ["Wrote code."]}]}
    text = pdf_text(render_pdf(minimal))
    assert "SUMMARY" in text and "EXPERIENCE" in text
    assert "PROJECTS" not in text and "CERTIFICATIONS" not in text
    assert "2023-01 - Present" in text


def test_long_resume_spans_pages_in_order(resume):
    big = copy.deepcopy(resume)
    big["experience"][0]["bullets"] = [f"Delivered numbered item {i:02d} for the platform." for i in range(80)]
    data = render_pdf(big)
    assert len(PdfReader(io.BytesIO(data)).pages) >= 2
    text = flat(pdf_text(data))
    positions = [text.index(f"item {i:02d} ") for i in range(80)]
    assert positions == sorted(positions)


def test_docx_has_same_sections_and_content(resume):
    doc = Document(io.BytesIO(render_docx(resume)))
    headings = [p.text for p in doc.paragraphs if p.style.name == "Heading 1"]
    assert headings == HEADINGS
    assert doc.paragraphs[0].text == "Alex Demo"
    bullets = [p.text for p in doc.paragraphs if p.style.name == "List Bullet"]
    expected = [b for job in resume["experience"] for b in job["bullets"]]
    assert bullets[: len(expected)] == expected
    body = "\n".join(p.text for p in doc.paragraphs)
    for skill in resume["skills"]:
        assert skill in body
    assert not doc.tables and not doc.inline_shapes
    assert doc.core_properties.author == "Alex Demo"


def test_html_escapes_user_text(resume):
    resume["summary"] = "<script>alert(1)</script> & more"
    resume["experience"][0]["bullets"][0] = '<img src=x onerror="x()">'
    out = render_html(resume)
    assert "<script>alert" not in out and "<img" not in out
    assert "&lt;script&gt;alert(1)&lt;/script&gt; &amp; more" in out
    assert "<table" not in out


def test_html_headings_order_and_single_column(resume):
    out = render_html(resume)
    positions = [out.index(f"<h2>{h}</h2>") for h in HEADINGS]
    assert positions == sorted(positions)
    assert "column" not in out and "float" not in out and "grid" not in out


def test_cover_letter_pdf_text(resume):
    text = "Dear Hiring Team at Demo Corp,\n\nFirst — paragraph.\n\nSecond paragraph.\n\nRegards,\nAlex Demo"
    out = pdf_text(render_cover_letter_pdf(text, resume))
    assert out.splitlines()[0] == "Alex Demo"
    assert out.index("Dear Hiring Team") < out.index("First - paragraph.") < out.index("Second paragraph.")
    assert out.rstrip().endswith("Regards,\nAlex Demo")
