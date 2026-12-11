import io
import json

from automation.log import JsonLogger, mask


def test_mask_sensitive_keys_and_literals():
    secret = "eyJhbGciOiJIUzI1NiJ9.secret"
    data = {"apikey": secret, "Authorization": "Bearer x", "nested": {"service_role_key": "abc"},
            "msg": f"failed with {secret}", "empty_token": "", "count": 3}
    out = mask(data, (secret,))
    assert out["apikey"] == "***" and out["Authorization"] == "***" and out["nested"]["service_role_key"] == "***"
    assert out["msg"] == "failed with ***" and out["empty_token"] == "" and out["count"] == 3


def test_logger_writes_json_lines_masked():
    stream = io.StringIO()
    JsonLogger(stream, secrets=["supersecretvalue"]).error("db_error", error="401 for supersecretvalue",
                                                           headers={"apikey": "supersecretvalue"})
    rec = json.loads(stream.getvalue())
    assert rec["level"] == "error" and rec["event"] == "db_error"
    assert "supersecretvalue" not in stream.getvalue() and rec["headers"]["apikey"] == "***"
