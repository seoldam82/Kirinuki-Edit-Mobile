import { S3Client, CopyObjectCommand, PutObjectCommand, GetObjectCommand, DeleteObjectCommand, HeadBucketCommand, HeadObjectCommand, ListObjectsV2Command } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { randomUUID } from "node:crypto";
const s3 = new S3Client({ region: "auto", endpoint: `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
  credentials: { accessKeyId: process.env.R2_ACCESS_KEY_ID || "", secretAccessKey: process.env.R2_SECRET_ACCESS_KEY || "" },
  requestChecksumCalculation: "WHEN_REQUIRED", responseChecksumValidation: "WHEN_REQUIRED" });
const Bucket = () => process.env.R2_BUCKET;
export const MAX_UPLOAD = 100 * 1024 * 1024;
export const KINDS = ["src", "ref", "pv", "dl", "out", "mdl", "etc"];
export const newKey = (uid, kind) => `${KINDS.includes(kind) ? kind : "etc"}/${uid}/${randomUUID()}`;
export const ownKey = (uid, id) => typeof id === "string" && /^([a-z]{2,3}\/)?[\w-]+\/[\w-]+$/.test(id)
  && (id.startsWith(uid + "/") || KINDS.some(k => id.startsWith(`${k}/${uid}/`)));
export const putUrl = (key, type, size) => getSignedUrl(s3, new PutObjectCommand({ Bucket: Bucket(), Key: key, ContentType: type, ContentLength: size }),
  { expiresIn: 900, signableHeaders: new Set(["content-length", "content-type"]) });
export const getUrl = (key, name) => getSignedUrl(s3, new GetObjectCommand({ Bucket: Bucket(), Key: key,
  ...(name ? { ResponseContentDisposition: `attachment; filename="${name.replace(/[^\x20-\x7e]|["\\]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(name)}` } : {}) }), { expiresIn: 600 });
export const copy = (from, to) => s3.send(new CopyObjectCommand({ Bucket: Bucket(), Key: to, CopySource: `${Bucket()}/${from}` }));
export const remove = key => s3.send(new DeleteObjectCommand({ Bucket: Bucket(), Key: key }));
export const sizeOf = key => s3.send(new HeadObjectCommand({ Bucket: Bucket(), Key: key })).then(r => r.ContentLength || 0, () => 0);
export const prefixes = uid => [`${uid}/`, ...KINDS.map(k => `${k}/${uid}/`)];
export const check = () => s3.send(new HeadBucketCommand({ Bucket: Bucket() }));
export async function listAll(prefix) {
  const out = []; let token;
  do {
    const r = await s3.send(new ListObjectsV2Command({ Bucket: Bucket(), Prefix: prefix, ContinuationToken: token }));
    for (const o of r.Contents || []) out.push({ key: o.Key, size: o.Size || 0, at: o.LastModified ? +o.LastModified : 0 });
    token = r.IsTruncated ? r.NextContinuationToken : undefined;
  } while (token);
  return out;
}
