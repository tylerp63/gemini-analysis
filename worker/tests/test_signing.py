import time

import pytest

from worker.signing import SIGNATURE_HEADER, TIMESTAMP_HEADER, sign, signed_headers, verify

# Made with node:crypto: createHmac("sha256", "test-secret").update('1700000000.{"a":1}').digest("hex")
VECTOR = "8cb2c3355fca388e9ac2caec004f4d5d7045d74937ab5faad61dc11682247a9f"
BODY = b'{"a":1}'
NOW = 1_700_000_000


def test_matches_the_typescript_format():
    assert sign("test-secret", NOW, BODY) == VECTOR
    assert signed_headers("test-secret", BODY, now=NOW + 0.9) == {
        TIMESTAMP_HEADER: "1700000000",
        SIGNATURE_HEADER: VECTOR,
    }


def test_accepts_a_fresh_signature():
    assert verify("test-secret", str(NOW), VECTOR, BODY, now=NOW)
    assert verify("test-secret", str(NOW), VECTOR, BODY, now=NOW + 300)
    headers = signed_headers("test-secret", BODY)
    assert verify("test-secret", headers[TIMESTAMP_HEADER], headers[SIGNATURE_HEADER], BODY, time.time())


@pytest.mark.parametrize(
    ("timestamp", "signature", "body", "now"),
    [
        (str(NOW), VECTOR, BODY, NOW + 301),
        (str(NOW), VECTOR, BODY, NOW - 301),
        (str(NOW), VECTOR, b'{"a":2}', NOW),
        (str(NOW + 1), VECTOR, BODY, NOW),
        (str(NOW), VECTOR[:-1] + "0", BODY, NOW),
        (str(NOW), VECTOR.upper(), BODY, NOW),
        (str(NOW), "é", BODY, NOW),
        (str(NOW), None, BODY, NOW),
        (None, VECTOR, BODY, NOW),
        ("1700000000.0", VECTOR, BODY, NOW),
        ("-1", VECTOR, BODY, NOW),
        ("", VECTOR, BODY, NOW),
    ],
)
def test_refuses_everything_else(timestamp, signature, body, now):
    assert not verify("test-secret", timestamp, signature, body, now=now)


def test_refuses_an_empty_secret():
    with pytest.raises(ValueError):
        sign("", NOW, BODY)
