/// <reference types="vite/client" />
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import { GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { ComponentApi } from "../component/_generated/component.js";
import { api } from "../component/_generated/api.js";
import schema from "../component/schema.js";
import {
  createR2Client,
  r2EndpointForAccount,
  secretAccessKeyFromApiToken,
} from "../shared.js";
import { R2 } from "./index.js";

const mockComponent = {} as ComponentApi;
const modules = import.meta.glob("../component/**/*.ts");

const accountId = "0123456789abcdef0123456789abcdef";
const apiTokenId = "fedcba9876543210fedcba9876543210";
const apiToken = "test-cloudflare-api-token-value";

const ENV_KEYS = [
  "R2_BUCKET",
  "R2_ENDPOINT",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
  "R2_TOKEN",
  "R2_JURISDICTION",
  "CLOUDFLARE_API_TOKEN",
  "CLOUDFLARE_API_TOKEN_ID",
  "CLOUDFLARE_ACCOUNT_ID",
] as const;
let savedEnv: Record<string, string | undefined> = {};

beforeEach(() => {
  savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  for (const k of ENV_KEYS) delete process.env[k];
});
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
});

/** An independent SHA-256 (Web Crypto) to check the synchronous one. */
async function webCryptoSha256Hex(value: string) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

describe("secretAccessKeyFromApiToken", () => {
  it("matches the FIPS 180-2 SHA-256 test vector", () => {
    expect(secretAccessKeyFromApiToken("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });

  it("matches Web Crypto's SHA-256 of the token", async () => {
    expect(secretAccessKeyFromApiToken(apiToken)).toBe(
      await webCryptoSha256Hex(apiToken),
    );
  });
});

describe("r2EndpointForAccount", () => {
  it("builds the default endpoint", () => {
    expect(r2EndpointForAccount(accountId)).toBe(
      `https://${accountId}.r2.cloudflarestorage.com`,
    );
    expect(r2EndpointForAccount(accountId, "default")).toBe(
      `https://${accountId}.r2.cloudflarestorage.com`,
    );
  });

  it("builds jurisdiction endpoints", () => {
    expect(r2EndpointForAccount(accountId, "eu")).toBe(
      `https://${accountId}.eu.r2.cloudflarestorage.com`,
    );
    expect(r2EndpointForAccount(accountId, "fedramp")).toBe(
      `https://${accountId}.fedramp.r2.cloudflarestorage.com`,
    );
  });
});

describe("R2 with a Cloudflare API token", () => {
  it("derives the S3 config from options", () => {
    const r2 = new R2(mockComponent, {
      bucket: "test-bucket",
      apiToken,
      apiTokenId,
      accountId,
    });
    expect(r2.credentialSource).toBe("apiToken");
    expect(r2.config).toEqual({
      bucket: "test-bucket",
      endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
      accessKeyId: apiTokenId,
      secretAccessKey: secretAccessKeyFromApiToken(apiToken),
    });
  });

  it("reads CLOUDFLARE_* environment variables", () => {
    process.env.R2_BUCKET = "env-bucket";
    process.env.CLOUDFLARE_API_TOKEN = apiToken;
    process.env.CLOUDFLARE_API_TOKEN_ID = apiTokenId;
    process.env.CLOUDFLARE_ACCOUNT_ID = accountId;
    process.env.R2_JURISDICTION = "eu";
    const r2 = new R2(mockComponent);
    expect(r2.credentialSource).toBe("apiToken");
    expect(r2.config).toEqual({
      bucket: "env-bucket",
      endpoint: `https://${accountId}.eu.r2.cloudflarestorage.com`,
      accessKeyId: apiTokenId,
      secretAccessKey: secretAccessKeyFromApiToken(apiToken),
    });
  });

  it("falls back to R2_TOKEN, which the R2 token screen shows", () => {
    process.env.R2_BUCKET = "env-bucket";
    process.env.R2_TOKEN = apiToken;
    process.env.R2_ACCESS_KEY_ID = apiTokenId;
    process.env.R2_ENDPOINT = `https://${accountId}.r2.cloudflarestorage.com`;
    const r2 = new R2(mockComponent);
    expect(r2.credentialSource).toBe("apiToken");
    expect(r2.config.secretAccessKey).toBe(
      secretAccessKeyFromApiToken(apiToken),
    );
    expect(() => r2.client).not.toThrow();
  });

  it("presigns exactly the URL the equivalent S3 key pair would", async () => {
    const fromToken = new R2(mockComponent, {
      bucket: "test-bucket",
      apiToken,
      apiTokenId,
      accountId,
    });
    const fromPair = createR2Client({
      bucket: "test-bucket",
      endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
      accessKeyId: apiTokenId,
      secretAccessKey: await webCryptoSha256Hex(apiToken),
    });
    const signingDate = new Date("2026-12-04T12:00:00Z");
    for (const command of [
      new GetObjectCommand({ Bucket: "test-bucket", Key: "a/b.png" }),
      new PutObjectCommand({ Bucket: "test-bucket", Key: "a/b.png" }),
    ]) {
      const tokenUrl = await getSignedUrl(fromToken.client, command, {
        signingDate,
      });
      const pairUrl = await getSignedUrl(fromPair, command, { signingDate });
      expect(tokenUrl).toBe(pairUrl);
      const url = new URL(tokenUrl);
      expect(url.host).toBe(
        `test-bucket.${accountId}.r2.cloudflarestorage.com`,
      );
      expect(url.searchParams.get("X-Amz-Credential")).toBe(
        `${apiTokenId}/20261204/auto/s3/aws4_request`,
      );
    }
  });

  it("serves getUrl and generateUploadUrl", async () => {
    const r2 = new R2(mockComponent, {
      bucket: "test-bucket",
      apiToken,
      apiTokenId,
      accountId,
    });
    const download = new URL(await r2.getUrl("photo.jpg"));
    const { key, url } = await r2.generateUploadUrl("upload.jpg");
    const upload = new URL(url);
    expect(key).toBe("upload.jpg");
    for (const signed of [download, upload]) {
      expect(signed.host).toBe(
        `test-bucket.${accountId}.r2.cloudflarestorage.com`,
      );
      expect(signed.searchParams.get("X-Amz-Credential")).toMatch(
        new RegExp(`^${apiTokenId}/`),
      );
    }
  });

  it("signs URLs inside the component's queries", async () => {
    const r2 = new R2(mockComponent, {
      bucket: "test-bucket",
      apiToken,
      apiTokenId,
      accountId,
    });
    const t = convexTest(schema, modules);
    await t.run(async (ctx) => {
      await ctx.db.insert("metadata", {
        key: "photo.jpg",
        bucket: "test-bucket",
        lastModified: new Date(0).toISOString(),
        link: "https://example.com/objects/photo.jpg/details",
      });
    });
    const metadata = await t.query(api.lib.getMetadata, {
      key: "photo.jpg",
      ...r2.config,
    });
    const url = new URL(metadata!.url);
    expect(url.host).toBe(`test-bucket.${accountId}.r2.cloudflarestorage.com`);
    expect(url.searchParams.get("X-Amz-Credential")).toMatch(
      new RegExp(`^${apiTokenId}/`),
    );
  });
});

describe("credential precedence", () => {
  it("an S3 key pair in options beats an API token", () => {
    const r2 = new R2(mockComponent, {
      bucket: "b",
      endpoint: "https://pair.r2.cloudflarestorage.com",
      accessKeyId: "pair-key",
      secretAccessKey: "pair-secret",
      apiToken,
      apiTokenId,
      accountId,
    });
    expect(r2.credentialSource).toBe("s3KeyPair");
    expect(r2.config.secretAccessKey).toBe("pair-secret");
    expect(r2.config.endpoint).toBe("https://pair.r2.cloudflarestorage.com");
  });

  it("an S3 key pair in env beats a token in env (existing setups)", () => {
    process.env.R2_BUCKET = "b";
    process.env.R2_ENDPOINT = "https://pair.r2.cloudflarestorage.com";
    process.env.R2_ACCESS_KEY_ID = "pair-key";
    process.env.R2_SECRET_ACCESS_KEY = "pair-secret";
    process.env.R2_TOKEN = apiToken;
    process.env.CLOUDFLARE_API_TOKEN = apiToken;
    const r2 = new R2(mockComponent);
    expect(r2.credentialSource).toBe("s3KeyPair");
    expect(r2.config).toEqual({
      bucket: "b",
      endpoint: "https://pair.r2.cloudflarestorage.com",
      accessKeyId: "pair-key",
      secretAccessKey: "pair-secret",
    });
  });

  it("a token in options beats an S3 key pair in env", () => {
    process.env.R2_SECRET_ACCESS_KEY = "env-secret";
    const r2 = new R2(mockComponent, {
      bucket: "b",
      apiToken,
      apiTokenId,
      accountId,
    });
    expect(r2.credentialSource).toBe("apiToken");
    expect(r2.config.secretAccessKey).toBe(
      secretAccessKeyFromApiToken(apiToken),
    );
  });

  it("names the token variables when the token ID or account is missing", () => {
    const r2 = new R2(mockComponent, { bucket: "b", apiToken });
    expect(() => r2.client).toThrow("CLOUDFLARE_API_TOKEN_ID");
    expect(() => r2.client).toThrow("CLOUDFLARE_ACCOUNT_ID");
    expect(() => r2.client).not.toThrow("R2_SECRET_ACCESS_KEY");
  });
});
