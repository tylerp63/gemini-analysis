import "server-only";

import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CopyObjectCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListMultipartUploadsCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { limits } from "@/config/plans";
import { r2Env } from "@/lib/env";
import { inBatches } from "./batch";
import { matchPrefix, playbackKey, userPrefix } from "./keys";

export * from "./keys";

let cached: { client: S3Client; bucket: string } | undefined;

function r2() {
  if (!cached) {
    const env = r2Env();
    cached = {
      bucket: env.bucket,
      client: new S3Client({
        region: "auto",
        endpoint: env.endpoint,
        forcePathStyle: true,
        credentials: { accessKeyId: env.accessKeyId, secretAccessKey: env.secretAccessKey },
        // The SDK otherwise adds a CRC32 of an empty body to presigned links, and the browser's upload fails.
        requestChecksumCalculation: "WHEN_REQUIRED",
        responseChecksumValidation: "WHEN_REQUIRED",
      }),
    };
  }
  return cached;
}

/** True for "that object or upload does not exist". */
function isMissing(error: unknown): boolean {
  const info = error as { name?: string; $metadata?: { httpStatusCode?: number } } | null;
  return (
    ["NotFound", "NoSuchKey", "NoSuchUpload"].includes(info?.name ?? "") ||
    info?.$metadata?.httpStatusCode === 404
  );
}

// --- Multipart upload --------------------------------------------------------------------------------------

export const PART_SIZE = limits.upload.partSizeBytes;
export const partCount = (size: number) => Math.ceil(size / PART_SIZE);

export async function createMultipartUpload(key: string, contentType: string): Promise<string> {
  const { client, bucket } = r2();
  const result = await client.send(
    new CreateMultipartUploadCommand({ Bucket: bucket, Key: key, ContentType: contentType }),
  );
  if (!result.UploadId) throw new Error("R2 returned no upload id.");
  return result.UploadId;
}

/**
 * Links for the browser to PUT each part. The exact length is part of the signature, so a link cannot be used
 * to store more than the size that was declared.
 */
export async function presignParts(options: {
  key: string;
  uploadId: string;
  size: number;
  partNumbers: number[];
}): Promise<{ part_number: number; url: string }[]> {
  const { client, bucket } = r2();
  const count = partCount(options.size);
  return Promise.all(
    options.partNumbers.map(async (part) => ({
      part_number: part,
      url: await getSignedUrl(
        client,
        new UploadPartCommand({
          Bucket: bucket,
          Key: options.key,
          UploadId: options.uploadId,
          PartNumber: part,
          ContentLength: part === count ? options.size - PART_SIZE * (count - 1) : PART_SIZE,
        }),
        {
          expiresIn: limits.upload.partUrlTtlSeconds,
          signableHeaders: new Set(["host", "content-length"]),
        },
      ),
    })),
  );
}

/** Joins the parts. Returns false when R2 refuses them or no longer knows the upload. */
export async function completeMultipartUpload(
  key: string,
  uploadId: string,
  parts: { part_number: number; etag: string }[],
): Promise<boolean> {
  const { client, bucket } = r2();
  try {
    await client.send(
      new CompleteMultipartUploadCommand({
        Bucket: bucket,
        Key: key,
        UploadId: uploadId,
        MultipartUpload: {
          Parts: [...parts]
            .sort((a, b) => a.part_number - b.part_number)
            .map((part) => ({ PartNumber: part.part_number, ETag: part.etag })),
        },
      }),
    );
    return true;
  } catch (error) {
    const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
    if (isMissing(error) || (status !== undefined && status >= 400 && status < 500 && status !== 403)) {
      return false;
    }
    throw error;
  }
}

export async function abortMultipartUpload(key: string, uploadId: string): Promise<void> {
  const { client, bucket } = r2();
  try {
    await client.send(
      new AbortMultipartUploadCommand({ Bucket: bucket, Key: key, UploadId: uploadId }),
    );
  } catch (error) {
    if (!isMissing(error)) throw error;
  }
}

// --- Objects -----------------------------------------------------------------------------------------------

/** Size in bytes, or null when the object does not exist. */
export async function headObject(key: string): Promise<{ size: number } | null> {
  const { client, bucket } = r2();
  try {
    const result = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return { size: result.ContentLength ?? 0 };
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
}

/** A short-lived link to one object. `downloadName` makes the browser save it instead of playing it. */
export async function presignGet(key: string, ttl: number, downloadName?: string): Promise<string> {
  const { client, bucket } = r2();
  return getSignedUrl(
    client,
    new GetObjectCommand({
      Bucket: bucket,
      Key: key,
      ResponseContentType: "video/mp4",
      ...(downloadName && {
        ResponseContentDisposition: `attachment; filename="${downloadName.replace(/[^\w.-]/g, "_")}"`,
      }),
    }),
    { expiresIn: ttl },
  );
}

export function presignPlayback(userId: string, matchId: string, ttl: number): Promise<string> {
  return presignGet(playbackKey(userId, matchId), ttl);
}

export async function deleteObject(key: string): Promise<void> {
  const { client, bucket } = r2();
  await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
}

/** Used only by the simulated worker. */
export async function putObject(key: string, body: Uint8Array, contentType: string): Promise<void> {
  const { client, bucket } = r2();
  await client.send(
    new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType }),
  );
}

/** Used only by the simulated worker. */
export async function copyObject(from: string, to: string): Promise<void> {
  const { client, bucket } = r2();
  await client.send(
    new CopyObjectCommand({ Bucket: bucket, CopySource: `${bucket}/${from}`, Key: to }),
  );
}

async function deletePrefix(prefix: string): Promise<number> {
  const { client, bucket } = r2();

  // Open uploads first, so none can turn into an object after the objects are gone.
  let keyMarker: string | undefined;
  let uploadIdMarker: string | undefined;
  do {
    const page = await client.send(
      new ListMultipartUploadsCommand({
        Bucket: bucket,
        Prefix: prefix,
        KeyMarker: keyMarker,
        UploadIdMarker: uploadIdMarker,
      }),
    );
    await inBatches(page.Uploads ?? [], async (upload) => {
      if (upload.Key?.startsWith(prefix) && upload.UploadId) {
        await abortMultipartUpload(upload.Key, upload.UploadId);
      }
    });
    keyMarker = page.IsTruncated ? page.NextKeyMarker : undefined;
    uploadIdMarker = page.IsTruncated ? page.NextUploadIdMarker : undefined;
  } while (keyMarker);

  let deleted = 0;
  let token: string | undefined;
  do {
    const page = await client.send(
      new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ContinuationToken: token }),
    );
    // One request per object. The bulk call needs a checksum that S3-compatible stores disagree on.
    await inBatches(page.Contents ?? [], async (object) => {
      if (!object.Key?.startsWith(prefix)) return;
      await deleteObject(object.Key);
      deleted += 1;
    });
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
  return deleted;
}

/** Deletes every file a user owns and stops their open uploads. Returns the number of files deleted. */
export function deleteUserObjects(userId: string): Promise<number> {
  return deletePrefix(userPrefix(userId));
}

/** Deletes every file of one match and stops its open uploads. Returns the number of files deleted. */
export function deleteMatchObjects(userId: string, matchId: string): Promise<number> {
  return deletePrefix(matchPrefix(userId, matchId));
}
