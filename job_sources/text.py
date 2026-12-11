"""HTML -> plain text with the stdlib parser (job text is untrusted; we only keep text)."""
from __future__ import annotations

import html
import re
from html.parser import HTMLParser

_BLOCK = {"p", "br", "div", "li", "ul", "ol", "tr", "h1", "h2", "h3", "h4", "h5", "h6", "section", "article"}
_SKIP = {"script", "style", "noscript", "template"}


class _TextParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []
        self._skip = 0

    def handle_starttag(self, tag: str, attrs: object) -> None:
        if tag in _SKIP:
            self._skip += 1
        elif tag in _BLOCK:
            self.parts.append("\n")

    def handle_endtag(self, tag: str) -> None:
        if tag in _SKIP and self._skip:
            self._skip -= 1
        elif tag in _BLOCK:
            self.parts.append("\n")

    def handle_data(self, data: str) -> None:
        if not self._skip:
            self.parts.append(data)


def html_to_text(value: str | None, *, unescape_first: bool = False) -> str:
    """Strip tags, keep line breaks at block elements, collapse spaces. `unescape_first` for
    feeds that entity-escape their HTML (Greenhouse `content`)."""
    if not value:
        return ""
    if unescape_first:
        value = html.unescape(value)
    parser = _TextParser()
    parser.feed(value)
    parser.close()
    lines = (re.sub(r"[ \t\r\f\v ]+", " ", ln).strip() for ln in "".join(parser.parts).split("\n"))
    return re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip()
