import json
from pathlib import Path

import httpx
import pytest

from automation.mock import handler
from job_sources.http import HttpClient

FIXTURES = Path(__file__).parent / "fixtures"


def load_json(name: str):
    return json.loads((FIXTURES / name).read_text(encoding="utf-8"))


@pytest.fixture
def sleeps() -> list[float]:
    return []


@pytest.fixture
def fixture_http(sleeps) -> HttpClient:
    return HttpClient(transport=httpx.MockTransport(handler), sleep=sleeps.append)
