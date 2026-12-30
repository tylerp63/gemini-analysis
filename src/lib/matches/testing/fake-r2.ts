import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CopyObjectCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
  ListMultipartUploadsCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { mockClient } from "aws-sdk-client-mock";

function awsError(name: string, status: number): Error {
  return Object.assign(new Error(name), { name, $metadata: { httpStatusCode: status } });
}

/** An in-memory bucket behind the real S3 client class. Pages hold two items, to exercise paging. */
export function fakeR2() {
  const mock = mockClient(S3Client);
  const objects = new Map<string, number>();
  const uploads = new Map<string, string>();
  const state = {
    objects,
    uploads,
    /** Size that the next joined upload turns out to have. */
    nextSize: 0,
    failDeletes: false,
  };
  let counter = 0;
  const PAGE = 2;

  mock.on(CreateMultipartUploadCommand).callsFake((input: { Key: string }) => {
    const id = `upload-${(counter += 1)}`;
    uploads.set(id, input.Key);
    return { UploadId: id };
  });
  mock.on(CompleteMultipartUploadCommand).callsFake((input: { Key: string; UploadId: string }) => {
    if (!uploads.delete(input.UploadId)) throw awsError("NoSuchUpload", 404);
    objects.set(input.Key, state.nextSize);
    return {};
  });
  mock.on(AbortMultipartUploadCommand).callsFake((input: { UploadId: string }) => {
    if (!uploads.delete(input.UploadId)) throw awsError("NoSuchUpload", 404);
    return {};
  });
  mock.on(HeadObjectCommand).callsFake((input: { Key: string }) => {
    if (!objects.has(input.Key)) throw awsError("NotFound", 404);
    return { ContentLength: objects.get(input.Key) };
  });
  mock.on(DeleteObjectCommand).callsFake((input: { Key: string }) => {
    if (state.failDeletes) throw awsError("InternalError", 500);
    objects.delete(input.Key);
    return {};
  });
  mock.on(PutObjectCommand).callsFake((input: { Key: string; Body: Uint8Array }) => {
    objects.set(input.Key, input.Body.length);
    return {};
  });
  mock.on(CopyObjectCommand).callsFake((input: { Key: string; CopySource: string }) => {
    const size = objects.get(input.CopySource.slice(input.CopySource.indexOf("/") + 1));
    if (size === undefined) throw awsError("NoSuchKey", 404);
    objects.set(input.Key, size);
    return {};
  });
  mock
    .on(ListObjectsV2Command)
    .callsFake((input: { Prefix: string; ContinuationToken?: string }) => {
      const after = input.ContinuationToken ?? "";
      const keys = [...objects.keys()].filter((k) => k.startsWith(input.Prefix) && k > after).sort();
      return {
        Contents: keys.slice(0, PAGE).map((Key) => ({ Key })),
        IsTruncated: keys.length > PAGE,
        NextContinuationToken: keys[PAGE - 1],
      };
    });
  mock.on(ListMultipartUploadsCommand).callsFake((input: { Prefix: string }) => ({
    Uploads: [...uploads]
      .filter(([, key]) => key.startsWith(input.Prefix))
      .map(([UploadId, Key]) => ({ UploadId, Key })),
    IsTruncated: false,
  }));
  return state;
}
