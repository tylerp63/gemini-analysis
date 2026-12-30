"""Cloudflare R2 through its S3 API."""

from __future__ import annotations

import logging
from collections.abc import Mapping
from pathlib import Path
from typing import Any, Protocol

from .errors import WorkerError

log = logging.getLogger("spf.storage")


class Storage(Protocol):
    def metadata(self, key: str) -> dict[str, str] | None:
        """The object's own metadata, or None when it does not exist."""

    def download(self, key: str, path: Path) -> None: ...

    def upload(self, path: Path, key: str, metadata: Mapping[str, str]) -> None: ...

    def delete(self, key: str) -> None: ...


def _missing(error: Any) -> bool:
    code = str(getattr(error, "response", {}).get("Error", {}).get("Code", ""))
    return code in ("404", "NoSuchKey", "NotFound")


class R2Storage:
    def __init__(
        self, account_id: str, access_key: str, secret_key: str, bucket: str, endpoint: str = ""
    ) -> None:
        import boto3
        from boto3.s3.transfer import TransferConfig
        from botocore.config import Config

        self._bucket = bucket
        self._transfer = TransferConfig(
            multipart_threshold=64 * 1024 * 1024, multipart_chunksize=64 * 1024 * 1024, max_concurrency=8
        )
        self._client = boto3.client(
            "s3",
            endpoint_url=endpoint or f"https://{account_id}.r2.cloudflarestorage.com",
            region_name="auto",
            aws_access_key_id=access_key,
            aws_secret_access_key=secret_key,
            config=Config(
                signature_version="s3v4",
                retries={"max_attempts": 8, "mode": "standard"},
                connect_timeout=15,
                read_timeout=120,
                # R2 does not support every checksum that newer AWS clients send by default.
                request_checksum_calculation="when_required",
                response_checksum_validation="when_required",
            ),
        )

    def _fail(self, action: str, error: Exception) -> WorkerError:
        code = getattr(error, "response", {}).get("Error", {}).get("Code", type(error).__name__)
        return WorkerError("INTERNAL", f"storage {action} failed: {code}")

    def metadata(self, key: str) -> dict[str, str] | None:
        try:
            return dict(self._client.head_object(Bucket=self._bucket, Key=key).get("Metadata", {}))
        except Exception as error:
            if _missing(error):
                return None
            raise self._fail("head", error) from None

    def download(self, key: str, path: Path) -> None:
        try:
            self._client.download_file(self._bucket, key, str(path), Config=self._transfer)
        except Exception as error:
            if _missing(error):
                raise WorkerError("VIDEO_UNAVAILABLE", "the stored video is missing") from None
            raise self._fail("download", error) from None

    def upload(self, path: Path, key: str, metadata: Mapping[str, str]) -> None:
        try:
            self._client.upload_file(
                str(path),
                self._bucket,
                key,
                ExtraArgs={"ContentType": "video/mp4", "Metadata": dict(metadata)},
                Config=self._transfer,
            )
        except Exception as error:
            raise self._fail("upload", error) from None

    def delete(self, key: str) -> None:
        try:
            self._client.delete_object(Bucket=self._bucket, Key=key)
        except Exception as error:
            raise self._fail("delete", error) from None
