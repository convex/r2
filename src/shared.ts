import { v, type GenericValidator, type Infer } from "convex/values";
import { S3Client } from "@aws-sdk/client-s3";
import { Sha256 } from "@aws-crypto/sha256-js";

/**
 * The S3 secret access key for a Cloudflare API token with R2 permissions:
 * the hex-encoded SHA-256 of the token value. The matching access key ID is
 * the token's ID.
 *
 * Hashed synchronously so the derived pair can be computed wherever the
 * config is, including queries and mutations that presign URLs.
 */
export const secretAccessKeyFromApiToken = (apiToken: string) => {
  const hash = new Sha256();
  hash.update(apiToken);
  return Array.from(hash.digestSync(), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
};

/**
 * The S3 endpoint for an account's R2 buckets. Buckets created in a
 * jurisdiction are only reachable through that jurisdiction's endpoint.
 */
export const r2EndpointForAccount = (
  accountId: string,
  jurisdiction?: string,
) => {
  const subdomain =
    jurisdiction && jurisdiction !== "default"
      ? `${accountId}.${jurisdiction}`
      : accountId;
  return `https://${subdomain}.r2.cloudflarestorage.com`;
};

export const r2ConfigValidator = v.object({
  bucket: v.string(),
  endpoint: v.string(),
  accessKeyId: v.string(),
  secretAccessKey: v.string(),
});

export const createR2Client = (args: Infer<typeof r2ConfigValidator>) => {
  return new S3Client({
    region: "auto",
    endpoint: args.endpoint,
    credentials: {
      accessKeyId: args.accessKeyId,
      secretAccessKey: args.secretAccessKey,
    },
    // Blob bodies crash the auto-checksum path in non-Node runtimes.
    // Workaround per aws/aws-sdk-js-v3#6834.
    requestChecksumCalculation: "WHEN_REQUIRED",
  });
};

export const paginationReturnValidator = (docValidator: GenericValidator) =>
  v.object({
    page: v.array(docValidator),
    isDone: v.boolean(),
    continueCursor: v.string(),
    splitCursor: v.optional(v.union(v.null(), v.string())),
    pageStatus: v.optional(
      v.union(
        v.null(),
        v.literal("SplitRecommended"),
        v.literal("SplitRequired"),
      ),
    ),
  });
