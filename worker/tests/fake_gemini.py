"""A local HTTP server that speaks enough of the Gemini API for the real SDK to run against it."""

from __future__ import annotations

import json
import re
import threading
from collections.abc import Callable
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

from .helpers import RAW_SUMMARY, raw_identity, raw_rally, reply

Handler = Callable[[dict[str, Any]], tuple[int, dict[str, Any]]]


def api_error(code: int, status: str, message: str = "failed") -> tuple[int, dict[str, Any]]:
    return code, {"error": {"code": code, "status": status, "message": message}}


def camel(value: Any) -> Any:
    """The SDK mixes snake_case and camelCase, and the real API accepts both. The tests read camelCase."""
    if isinstance(value, list):
        return [camel(item) for item in value]
    if isinstance(value, dict):
        return {
            re.sub(r"_(\w)", lambda m: m.group(1).upper(), key): item
            if key == "responseJsonSchema"
            else camel(item)
            for key, item in value.items()
        }
    return value


def stage_of(body: dict[str, Any]) -> str:
    fields = body["generationConfig"]["responseJsonSchema"]["properties"]
    return "identify" if "is_volleyball" in fields else "tag" if "rallies" in fields else "summarize"


def clip_of(body: dict[str, Any]) -> tuple[float, float]:
    video = next(p["videoMetadata"] for p in body["contents"][0]["parts"] if "videoMetadata" in p)
    return float(video["startOffset"].rstrip("s")), float(video["endOffset"].rstrip("s"))


def match_player(times: list[tuple[float, str]]) -> Handler:
    """Answers every stage for a match with a rally at each time, won by the given team."""

    def answer(body: dict[str, Any]) -> tuple[int, dict[str, Any]]:
        stage = stage_of(body)
        if stage == "identify":
            return 200, reply(raw_identity(clip_of(body)[0]))
        if stage == "summarize":
            return 200, reply(RAW_SUMMARY)
        start, end = clip_of(body)
        seen = [raw_rally(t, winner) for t, winner in times if start <= t and t + 4 <= end]
        minutes = f"{int(start) // 60:02d}:{int(start) % 60:02d}"
        return 200, reply({"first_frame_timestamp": minutes, "rallies": seen})

    return answer


class FakeGemini:
    """Also works as a plain HTTP proxy, which is how the key injection test uses it."""

    def __init__(self, answer: Handler, real_key: str | None = None) -> None:
        self.answer = answer
        self.requests: list[dict[str, Any]] = []
        self.keys: list[str | None] = []
        self.paths: list[str] = []
        self.files: dict[str, int] = {}
        self.deleted: list[str] = []
        self._lock = threading.Lock()
        outer = self

        class Server(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, *args: Any) -> None:
                pass

            def _send(self, code: int, value: dict[str, Any], headers: dict[str, str] | None = None) -> None:
                data = json.dumps(value).encode()
                self.send_response(code)
                self.send_header("content-type", "application/json")
                self.send_header("content-length", str(len(data)))
                for name, text in (headers or {}).items():
                    self.send_header(name, text)
                self.end_headers()
                self.wfile.write(data)

            def _body(self) -> bytes:
                return self.rfile.read(int(self.headers.get("content-length") or 0))

            def _file(self, name: str) -> dict[str, Any]:
                return {
                    "name": name,
                    "uri": f"{outer.url}/v1beta/{name}",
                    "mimeType": "video/mp4",
                    "state": "ACTIVE",
                }

            def do_POST(self) -> None:
                body = self._body()
                with outer._lock:
                    outer.keys.append(self.headers.get("x-goog-api-key"))
                    outer.paths.append(self.path)
                if self.path.startswith("/put/"):
                    outer.files[self.path[5:]] += len(body)
                    done = "finalize" in self.headers.get("x-goog-upload-command", "")
                    self._send(
                        200,
                        {"file": self._file(self.path[5:])},
                        {"x-goog-upload-status": "final" if done else "active"},
                    )
                elif "/upload/" in self.path:
                    name = f"files/f{len(outer.files)}"
                    outer.files[name] = 0
                    self._send(200, {}, {"x-goog-upload-url": f"{outer.url}/put/{name}"})
                else:
                    if real_key and self.headers.get("x-goog-api-key") == "placeholder":
                        # What an injecting proxy does before it passes the request on.
                        self.headers.replace_header("x-goog-api-key", real_key)
                    if real_key and self.headers.get("x-goog-api-key") != real_key:
                        self._send(*api_error(400, "INVALID_ARGUMENT", "API key not valid."))
                        return
                    request = camel(json.loads(body))
                    with outer._lock:
                        outer.requests.append(request)
                    parts = [part for content in request["contents"] for part in content["parts"]]
                    if any("mediaProcessing" in p and not p["fileData"].get("mimeType") for p in parts):
                        message = "mime_type must be set when media_processing is specified."
                        self._send(*api_error(400, "INVALID_ARGUMENT", message))
                        return
                    self._send(*outer.answer(request))

            def do_GET(self) -> None:
                self._send(200, self._file(re.search(r"files/\w+", self.path).group()))

            def do_DELETE(self) -> None:
                outer.deleted.append(re.search(r"files/\w+", self.path).group())
                self._send(200, {})

        self._server = ThreadingHTTPServer(("127.0.0.1", 0), Server)
        self.url = f"http://127.0.0.1:{self._server.server_port}"
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)

    def __enter__(self) -> FakeGemini:
        self._thread.start()
        return self

    def __exit__(self, *error: object) -> None:
        self._server.shutdown()
        self._server.server_close()

    def stages(self) -> list[str]:
        return [stage_of(request) for request in self.requests]
