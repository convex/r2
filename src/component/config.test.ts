/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api.js";
import schema from "./schema.js";
import { DeleteObjectCommand, S3Client } from "@aws-sdk/client-s3";

const modules = import.meta.glob("./**/*.ts");

const envConfig = {
  R2_BUCKET: "env-bucket",
  R2_ENDPOINT: "https://env.r2.cloudflarestorage.com",
  R2_ACCESS_KEY_ID: "env-key",
  R2_SECRET_ACCESS_KEY: "env-secret",
};

const clientConfig = {
  bucket: "client-bucket",
  endpoint: "https://client.r2.cloudflarestorage.com",
  accessKeyId: "client-key",
  secretAccessKey: "client-secret",
};

let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  for (const name of Object.keys(envConfig)) {
    vi.stubEnv(name, "");
  }
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function setComponentEnv(values: Partial<typeof envConfig> = envConfig) {
  for (const [name, value] of Object.entries(values)) {
    vi.stubEnv(name, value);
  }
}

// Store one object's metadata under `bucket`, then list it. The presigned URL
// shows which bucket, endpoint and access key the component used.
async function listOne(
  bucket: string,
  args: Partial<typeof clientConfig> = {},
) {
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => {
    await ctx.db.insert("metadata", {
      key: "key-1",
      bucket,
      lastModified: new Date(0).toISOString(),
      link: "https://example.com/objects/key-1",
    });
  });
  const { page } = await t.query(api.lib.listMetadata, args);
  return page;
}

const deprecationWarning = expect.stringContaining(
  "Set R2_BUCKET, R2_ENDPOINT, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY as component env",
);

describe("R2 config", () => {
  it("uses the component env when the client sends nothing", async () => {
    setComponentEnv();
    const [doc] = await listOne("env-bucket");
    expect(doc.url).toContain("env-bucket.env.r2.cloudflarestorage.com/key-1");
    expect(doc.url).toContain("env-key");
    expect(warn).not.toHaveBeenCalled();
  });

  it("prefers the component env over the forwarded config", async () => {
    setComponentEnv();
    const page = await listOne("env-bucket", clientConfig);
    expect(page).toHaveLength(1);
    expect(page[0].url).toContain("env-key");
    expect(warn).not.toHaveBeenCalled();
  });

  it("falls back to the forwarded config with a warning", async () => {
    const [doc] = await listOne("client-bucket", clientConfig);
    expect(doc.url).toContain(
      "client-bucket.client.r2.cloudflarestorage.com/key-1",
    );
    expect(doc.url).toContain("client-key");
    expect(warn).toHaveBeenCalledWith(deprecationWarning);
  });

  it("uses the forwarded config when the component env is incomplete", async () => {
    // Never mix env and forwarded values, e.g. an env bucket with client keys.
    setComponentEnv({ R2_BUCKET: "env-bucket" });
    const [doc] = await listOne("client-bucket", clientConfig);
    expect(doc.url).toContain("client-bucket.client.r2");
    expect(doc.url).toContain("client-key");
  });

  it("throws when no config is set anywhere", async () => {
    await expect(listOne("any-bucket")).rejects.toThrow(
      "R2_BUCKET, R2_ENDPOINT, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY are not all set",
    );
  });

  it("deletes from the env bucket", async () => {
    setComponentEnv();
    const send = vi
      .spyOn(S3Client.prototype, "send")
      .mockResolvedValue({} as never);
    const t = convexTest(schema, modules);
    await t.action(api.lib.deleteR2Object, { key: "key-1", ...clientConfig });
    expect(send).toHaveBeenCalledOnce();
    const command = send.mock.calls[0][0] as DeleteObjectCommand;
    expect(command.input).toEqual({ Bucket: "env-bucket", Key: "key-1" });
  });

  it("old-style calls with full config args still validate", async () => {
    // Callers and queued jobs from older versions always pass all four.
    setComponentEnv();
    const t = convexTest(schema, modules);
    await t.mutation(api.lib.deleteMetadata, {
      key: "key-1",
      bucket: "env-bucket",
    });
    const page = await listOne("env-bucket", clientConfig);
    expect(page).toHaveLength(1);
  });
});
