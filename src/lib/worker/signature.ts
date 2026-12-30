import { createHmac, timingSafeEqual } from "node:crypto";
import {
  WORKER_SIGNATURE_HEADER,
  WORKER_SIGNATURE_MAX_AGE_SECONDS,
  WORKER_TIMESTAMP_HEADER,
} from "@/lib/contracts";

type Body = string | Uint8Array;

function digest(secret: string, timestamp: string, body: Body): Buffer {
  return createHmac("sha256", secret).update(`${timestamp}.`).update(body).digest();
}

const unixNow = () => Math.floor(Date.now() / 1000);

/** Headers for a request between the web app and the worker, in either direction. */
export function signedHeaders(secret: string, body: Body, now = unixNow()): Record<string, string> {
  const timestamp = String(now);
  return {
    "content-type": "application/json",
    [WORKER_TIMESTAMP_HEADER]: timestamp,
    [WORKER_SIGNATURE_HEADER]: digest(secret, timestamp, body).toString("hex"),
  };
}

/** Checks age and signature over the exact bytes received. */
export function verifySignature(
  secret: string,
  headers: Headers,
  body: Body,
  now = unixNow(),
): boolean {
  const timestamp = headers.get(WORKER_TIMESTAMP_HEADER) ?? "";
  const signature = headers.get(WORKER_SIGNATURE_HEADER) ?? "";
  if (!/^\d{1,12}$/.test(timestamp) || !/^[0-9a-f]{64}$/i.test(signature)) return false;
  if (Math.abs(now - Number(timestamp)) > WORKER_SIGNATURE_MAX_AGE_SECONDS) return false;
  return timingSafeEqual(digest(secret, timestamp, body), Buffer.from(signature, "hex"));
}
