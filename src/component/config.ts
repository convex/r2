import { v, type Infer } from "convex/values";
import { env } from "./_generated/server.js";
import type { r2ConfigValidator } from "../shared.js";

type R2Config = Infer<typeof r2ConfigValidator>;

// Deprecated: use the R2_* env vars.
export const r2ConfigArgs = {
  bucket: v.optional(v.string()),
  endpoint: v.optional(v.string()),
  accessKeyId: v.optional(v.string()),
  secretAccessKey: v.optional(v.string()),
};

const ENV_HINT =
  "app.use(r2, { env: { R2_BUCKET: app.env.R2_BUCKET, R2_ENDPOINT: app.env.R2_ENDPOINT, R2_ACCESS_KEY_ID: app.env.R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY: app.env.R2_SECRET_ACCESS_KEY } }) in convex/convex.config.ts";

// Prefer the component's R2_* env vars. Fall back to the deprecated config
// forwarded by the client.
export function resolveR2Config(forwarded: Partial<R2Config>): R2Config {
  const fromEnv = {
    bucket: env.R2_BUCKET,
    endpoint: env.R2_ENDPOINT,
    accessKeyId: env.R2_ACCESS_KEY_ID,
    secretAccessKey: env.R2_SECRET_ACCESS_KEY,
  };
  if (isComplete(fromEnv)) {
    return fromEnv;
  }
  const { bucket, endpoint, accessKeyId, secretAccessKey } = forwarded;
  const fromClient = { bucket, endpoint, accessKeyId, secretAccessKey };
  if (isComplete(fromClient)) {
    console.warn(
      `[r2] Using the R2 config passed by the R2 client, which is deprecated. Set R2_BUCKET, R2_ENDPOINT, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY as component env instead: ${ENV_HINT}`,
    );
    return fromClient;
  }
  throw new Error(
    `R2_BUCKET, R2_ENDPOINT, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY are not all set. Pass them as component env: ${ENV_HINT}`,
  );
}

function isComplete(config: Partial<R2Config>): config is R2Config {
  return Boolean(
    config.bucket &&
    config.endpoint &&
    config.accessKeyId &&
    config.secretAccessKey,
  );
}
