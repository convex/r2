import {
  type ApiFromModules,
  createFunctionHandle,
  type FunctionReference,
  type GenericActionCtx,
  type GenericDataModel,
  type GenericMutationCtx,
  type GenericQueryCtx,
  type PaginationOptions,
  internalMutationGeneric,
  mutationGeneric,
  paginationOptsValidator,
  queryGeneric,
} from "convex/server";
import { v, type Infer } from "convex/values";
import type { ComponentApi } from "../component/_generated/component.js";
import { GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import {
  createR2Client,
  paginationReturnValidator,
  r2ConfigValidator,
  r2EndpointForAccount,
  secretAccessKeyFromApiToken,
} from "../shared.js";
import schema from "../component/schema.js";
import { v4 as uuidv4 } from "uuid";
import { fileTypeFromBuffer } from "file-type";

export type R2Callbacks = {
  onSyncMetadata?: FunctionReference<
    "mutation",
    "internal",
    { bucket: string; key: string; isNew: boolean }
  >;
};

/**
 * Where the S3 credentials came from: an R2 S3 key pair, or derived from a
 * Cloudflare API token with R2 permissions.
 */
export type R2CredentialSource = "s3KeyPair" | "apiToken";

const fieldNames: Record<
  R2CredentialSource,
  Record<keyof Infer<typeof r2ConfigValidator>, string>
> = {
  s3KeyPair: {
    bucket: "R2_BUCKET",
    endpoint: "R2_ENDPOINT",
    accessKeyId: "R2_ACCESS_KEY_ID",
    secretAccessKey: "R2_SECRET_ACCESS_KEY",
  },
  apiToken: {
    bucket: "R2_BUCKET",
    endpoint: "CLOUDFLARE_ACCOUNT_ID",
    accessKeyId: "CLOUDFLARE_API_TOKEN_ID",
    secretAccessKey: "CLOUDFLARE_API_TOKEN",
  },
};

const parseConfig = (
  config: Infer<typeof r2ConfigValidator>,
  source: R2CredentialSource = "s3KeyPair",
) => {
  const envVarNames = fieldNames[source];
  const missingFields = Object.keys(envVarNames).filter(
    (key) => !config[key as keyof typeof config],
  );
  if (missingFields.length > 0) {
    const names = missingFields.map(
      (key) => envVarNames[key as keyof typeof envVarNames],
    );
    throw new Error(
      `R2 configuration is missing required fields: ${missingFields.join(", ")}\n` +
        `Set them via environment variables (${names.join(", ")}) ` +
        `or pass them as options to the R2 constructor.` +
        (source === "apiToken"
          ? "\nWith a Cloudflare API token, the token ID is the Access Key ID " +
            "shown when you created the token."
          : ""),
    );
  }
  return config;
};

const isNode = Boolean(process.execPath);

const uuid = isNode ? uuidv4 : crypto.randomUUID;

export const DEFAULT_BATCH_SIZE = 10;

const getFileType = async (file: Uint8Array | Buffer | Blob) => {
  if (isNode && (file instanceof Buffer || file instanceof Uint8Array)) {
    return (await fileTypeFromBuffer(file))?.mime;
  }
  if (file instanceof Blob) {
    return file.type;
  }
};

const parseFile = async (file: Uint8Array | Buffer | Blob) => {
  if (isNode && file instanceof Blob) {
    const buffer = await file.arrayBuffer();
    return new Uint8Array(buffer);
  }
  return file;
};

export type ClientApi = ApiFromModules<{
  client: ReturnType<R2["clientApi"]>;
}>["client"];

type QueryCtx = Pick<GenericQueryCtx<GenericDataModel>, "runQuery">;
type MutationCtx = Pick<
  GenericMutationCtx<GenericDataModel>,
  "runQuery" | "runMutation"
>;
type ActionCtx = Pick<
  GenericActionCtx<GenericDataModel>,
  "runQuery" | "runMutation" | "runAction"
>;

export class R2 {
  public readonly config: Infer<typeof r2ConfigValidator>;
  /** Whether `config` holds an R2 S3 key pair or one derived from an API token. */
  public readonly credentialSource: R2CredentialSource;
  private _client: S3Client | undefined;

  /**
   * The configured S3Client for direct access to the R2 bucket.
   */
  get client(): S3Client {
    if (!this._client) {
      this._client = createR2Client(
        parseConfig(this.config, this.credentialSource),
      );
    }
    return this._client;
  }

  /**
   * @deprecated Use `client` instead.
   */
  get r2(): S3Client {
    return this.client;
  }

  /**
   * Backend API for the R2 component.
   * Responsible for exposing the `client` API to the client, and having
   * convenience methods for interacting with the component from the backend.
   *
   * Typically used like:
   *
   * ```ts
   * const r2 = new R2(components.r2);
   * export const {
   * ... // see {@link clientApi} docstring for details
   * } = r2.clientApi({...});
   * ```
   *
   * @param component - Generally `components.r2` from
   * `./_generated/api` once you've configured it in `convex.config.ts`.
   * @param options - Optional config object. If not provided, values are read
   * from environment variables.
   *   - `bucket` - The R2 bucket name. Falls back to `R2_BUCKET` env var.
   *   - `endpoint` - The R2 endpoint URL. Falls back to `R2_ENDPOINT` env var.
   *   - `accessKeyId` - The R2 access key ID. Falls back to `R2_ACCESS_KEY_ID` env var.
   *   - `secretAccessKey` - The R2 secret access key. Falls back to `R2_SECRET_ACCESS_KEY` env var.
   *
   *   Instead of the S3 key pair, a Cloudflare API token with R2 permissions
   *   can be used. The S3 key pair is derived from it.
   *   - `apiToken` - Falls back to `CLOUDFLARE_API_TOKEN`, then `R2_TOKEN`.
   *   - `apiTokenId` - The token's ID (its S3 Access Key ID). Falls back to
   *     `CLOUDFLARE_API_TOKEN_ID`.
   *   - `accountId` - Used to build the endpoint. Falls back to
   *     `CLOUDFLARE_ACCOUNT_ID`.
   *   - `jurisdiction` - For buckets created in a jurisdiction, such as "eu".
   *     Falls back to `R2_JURISDICTION`.
   *
   *   An S3 key pair takes precedence over an API token, and options take
   *   precedence over environment variables.
   *   - `defaultBatchSize` - The default batch size to use for pagination.
   */
  constructor(
    public component: ComponentApi,
    public options: {
      bucket?: string;
      endpoint?: string;
      accessKeyId?: string;
      secretAccessKey?: string;
      /** @deprecated Use `bucket` instead. */
      R2_BUCKET?: string;
      /** @deprecated Use `endpoint` instead. */
      R2_ENDPOINT?: string;
      /** @deprecated Use `accessKeyId` instead. */
      R2_ACCESS_KEY_ID?: string;
      /** @deprecated Use `secretAccessKey` instead. */
      R2_SECRET_ACCESS_KEY?: string;
      apiToken?: string;
      apiTokenId?: string;
      accountId?: string;
      jurisdiction?: string;
      defaultBatchSize?: number;
    } = {},
  ) {
    const env = process.env;
    const bucket = options?.bucket ?? options?.R2_BUCKET ?? env.R2_BUCKET!;
    const optionSecret =
      options?.secretAccessKey ?? options?.R2_SECRET_ACCESS_KEY;
    // Options beat environment variables, and at each level an S3 key pair
    // beats an API token, so existing setups keep their behavior.
    const apiToken =
      optionSecret !== undefined
        ? undefined
        : (options?.apiToken ??
          (env.R2_SECRET_ACCESS_KEY !== undefined
            ? undefined
            : (env.CLOUDFLARE_API_TOKEN ?? env.R2_TOKEN)));

    if (apiToken === undefined) {
      this.credentialSource = "s3KeyPair";
      this.config = {
        bucket,
        endpoint: options?.endpoint ?? options?.R2_ENDPOINT ?? env.R2_ENDPOINT!,
        accessKeyId:
          options?.accessKeyId ??
          options?.R2_ACCESS_KEY_ID ??
          env.R2_ACCESS_KEY_ID!,
        secretAccessKey: optionSecret ?? env.R2_SECRET_ACCESS_KEY!,
      };
      return;
    }

    this.credentialSource = "apiToken";
    const jurisdiction = options?.jurisdiction ?? env.R2_JURISDICTION;
    const optionEndpoint =
      options?.endpoint ??
      options?.R2_ENDPOINT ??
      (options?.accountId
        ? r2EndpointForAccount(options.accountId, jurisdiction)
        : undefined);
    const envEndpoint =
      env.R2_ENDPOINT ??
      (env.CLOUDFLARE_ACCOUNT_ID
        ? r2EndpointForAccount(env.CLOUDFLARE_ACCOUNT_ID, jurisdiction)
        : undefined);
    this.config = {
      bucket,
      endpoint: (optionEndpoint ?? envEndpoint)!,
      accessKeyId:
        options?.apiTokenId ??
        options?.accessKeyId ??
        options?.R2_ACCESS_KEY_ID ??
        env.CLOUDFLARE_API_TOKEN_ID ??
        env.R2_ACCESS_KEY_ID!,
      secretAccessKey: apiToken ? secretAccessKeyFromApiToken(apiToken) : "",
    };
  }
  /**
   * Get a signed URL for serving an object from R2.
   *
   * @param key - The R2 object key.
   * @param options - Optional config object.
   *   - `expiresIn` - The number of seconds until the URL expires (default: 900, max: 604800 for 7 days).
   * @returns A promise that resolves to a signed URL for the object.
   */
  async getUrl(key: string, options: { expiresIn?: number } = {}) {
    const { expiresIn = 900 } = options;
    return await getSignedUrl(
      this.client,
      new GetObjectCommand({ Bucket: this.config.bucket, Key: key }),
      { expiresIn },
    );
  }
  /**
   * Generate a signed URL for uploading an object to R2.
   *
   * @param customKey (optional) - A custom R2 object key to use. Must be unique.
   * @returns A promise that resolves to an object with the following fields:
   *   - `key` - The R2 object key.
   *   - `url` - A signed URL for uploading the object.
   */
  async generateUploadUrl(customKey?: string) {
    const key = customKey || crypto.randomUUID();
    const url = await getSignedUrl(
      this.client,
      new PutObjectCommand({ Bucket: this.config.bucket, Key: key }),
    );
    return { key, url };
  }

  /**
   * Store a blob in R2 and sync the metadata to Convex.
   *
   * @param ctx - A Convex action context.
   * @param blob - The blob to store.
   * @param opts - Optional config object.
   *   - `key`          - A custom R2 object key to use (uuid if not provided).
   *   - `type`         - The MIME type of the blob (will be inferred if not provided).
   *   - `disposition`  - The ContentDisposition header to let the browser know how to handle the file.
   *   - `cacheControl` - The Cache-Control header to set on the object (e.g. "max-age=3600").
   * @returns A promise that resolves to the key of the stored object.
   */

  async store(
    ctx: ActionCtx,
    file: Uint8Array | Buffer | Blob,
    opts:
      | string
      | {
          key?: string;
          type?: string;
          disposition?: string;
          cacheControl?: string;
        } = {},
  ) {
    if (typeof opts === "string") {
      opts = { key: opts };
    }
    if (opts.key) {
      const existingMetadataForKey = await ctx.runQuery(
        this.component.lib.getMetadata,
        {
          key: opts.key,
          ...this.config,
        },
      );
      if (existingMetadataForKey) {
        throw new Error(
          `Metadata already exists for key ${opts.key}. Please use a unique key.`,
        );
      }
    }
    const key = opts.key || uuid();

    const parsedFile = await parseFile(file);
    const fileType = await getFileType(parsedFile);

    const command = new PutObjectCommand({
      Bucket: this.config.bucket,
      Key: key,
      Body: parsedFile,
      ContentType: opts.type || fileType,
      ContentDisposition: opts.disposition,
      CacheControl: opts.cacheControl,
    });
    await this.client.send(command);
    await ctx.runAction(this.component.lib.syncMetadata, {
      key: key,
      ...this.config,
    });
    return key;
  }

  /**
   * Retrieve R2 object metadata and store in Convex.
   *
   * @param ctx - A Convex action context.
   * @param key - The R2 object key.
   * @returns A promise that resolves when the metadata is synced.
   */
  async syncMetadata(ctx: ActionCtx, key: string) {
    await ctx.runAction(this.component.lib.syncMetadata, {
      key: key,
      ...this.config,
    });
  }
  /**
   * Retrieve R2 object metadata from Convex.
   *
   * @param ctx - A Convex query context.
   * @param key - The R2 object key.
   * @returns A promise that resolves to the metadata for the object.
   */
  async getMetadata(ctx: QueryCtx | MutationCtx | ActionCtx, key: string) {
    return ctx.runQuery(this.component.lib.getMetadata, {
      key: key,
      ...this.config,
    });
  }
  /**
   * Retrieve all metadata from Convex for a given bucket.
   *
   * @param ctx - A Convex query context.
   * @param limit (optional) - The maximum number of documents to return.
   * @param cursor (optional) - The cursor to start the page from.
   * @param opts (optional) - `endCursor`, `maximumRowsRead` and
   *   `maximumBytesRead`, as in `PaginationOptions`.
   * @returns A promise that resolves to an array of metadata documents.
   */
  async listMetadata(
    ctx: QueryCtx | MutationCtx | ActionCtx,
    limit?: number,
    cursor?: string | null,
    opts?: Pick<
      PaginationOptions,
      "endCursor" | "maximumRowsRead" | "maximumBytesRead"
    >,
  ) {
    return ctx.runQuery(this.component.lib.listMetadata, {
      ...this.config,
      limit: limit,
      cursor: cursor ?? undefined,
      endCursor: opts?.endCursor,
      maximumRowsRead: opts?.maximumRowsRead,
      maximumBytesRead: opts?.maximumBytesRead,
    });
  }
  /**
   * Delete an object from R2.
   *
   * @param ctx - A Convex action context.
   * @param key - The R2 object key.
   * @returns A promise that resolves when the object is deleted.
   */
  async deleteObject(ctx: MutationCtx | ActionCtx, key: string) {
    await ctx.runMutation(this.component.lib.deleteObject, {
      key: key,
      ...this.config,
    });
  }
  /**
   * Expose the client API to the client for use with the `useUploadFile` hook.
   * If you export these in `convex/r2.ts`, pass `api.r2`
   * to the `useUploadFile` hook.
   *
   * It allows you to define optional read, upload, and delete permissions.
   *
   * You can pass the optional type argument `<DataModel>` to have the `ctx`
   * parameter specific to your tables.
   *
   * ```ts
   * import { DataModel } from "./convex/_generated/dataModel";
   * // ...
   * export const { ... } = r2.clientApi<DataModel>({...});
   * ```
   *
   * To define just one function to use for both, you can define it like this:
   * ```ts
   * async function checkPermissions(ctx: QueryCtx, id: string) {
   *   const user = await getAuthUser(ctx);
   *   if (!user || !(await canUserAccessDocument(user, id))) {
   *     throw new Error("Unauthorized");
   *   }
   * }
   * ```
   * @param opts - Optional callbacks.
   * @returns functions to export, so the `useUploadFile` hook can use them, or
   * for direct use in your own client code.
   */
  clientApi<DataModel extends GenericDataModel>(opts?: {
    checkReadKey?: (
      ctx: GenericQueryCtx<DataModel>,
      bucket: string,
      key: string,
    ) => void | Promise<void>;
    checkReadBucket?: (
      ctx: GenericQueryCtx<DataModel>,
      bucket: string,
    ) => void | Promise<void>;
    checkUpload?: (
      ctx: GenericQueryCtx<DataModel>,
      bucket: string,
    ) => void | Promise<void>;
    checkDelete?: (
      ctx: GenericQueryCtx<DataModel>,
      bucket: string,
      key: string,
    ) => void | Promise<void>;
    onUpload?: (
      ctx: GenericMutationCtx<DataModel>,
      bucket: string,
      key: string,
    ) => void | Promise<void>;
    onSyncMetadata?: (
      ctx: GenericMutationCtx<DataModel>,
      args: { bucket: string; key: string; isNew: boolean },
    ) => void | Promise<void>;
    onDelete?: (
      ctx: GenericMutationCtx<DataModel>,
      bucket: string,
      key: string,
    ) => void | Promise<void>;
    callbacks?: R2Callbacks;
  }) {
    return {
      /**
       * Generate a signed URL for uploading an object to R2.
       */
      generateUploadUrl: mutationGeneric({
        args: {},
        returns: v.object({
          key: v.string(),
          url: v.string(),
        }),
        handler: async (ctx) => {
          if (opts?.checkUpload) {
            await opts.checkUpload(ctx, this.config.bucket);
          }
          return this.generateUploadUrl();
        },
      }),
      /**
       * Retrieve R2 object metadata and store in Convex.
       */
      syncMetadata: mutationGeneric({
        args: {
          key: v.string(),
        },
        returns: v.null(),
        handler: async (ctx, args) => {
          if (opts?.checkUpload) {
            await opts.checkUpload(ctx, this.config.bucket);
          }
          if (opts?.onUpload) {
            await opts.onUpload(ctx, this.config.bucket, args.key);
          }
          await ctx.scheduler.runAfter(0, this.component.lib.syncMetadata, {
            key: args.key,
            onComplete: opts?.callbacks?.onSyncMetadata
              ? await createFunctionHandle(opts.callbacks?.onSyncMetadata)
              : undefined,
            ...this.config,
          });
        },
      }),
      onSyncMetadata: internalMutationGeneric({
        args: {
          key: v.string(),
          bucket: v.string(),
          isNew: v.boolean(),
        },
        returns: v.null(),
        handler: async (ctx, args) => {
          if (opts?.onSyncMetadata) {
            await opts.onSyncMetadata(ctx, {
              bucket: args.bucket,
              key: args.key,
              isNew: args.isNew,
            });
          }
        },
      }),
      /**
       * Retrieve metadata for an R2 object from Convex.
       */
      getMetadata: queryGeneric({
        args: {
          key: v.string(),
        },
        returns: v.union(
          v.object({
            ...schema.tables.metadata.validator.fields,
            url: v.string(),
            bucketLink: v.string(),
          }),
          v.null(),
        ),
        handler: async (ctx, args) => {
          if (opts?.checkReadKey) {
            await opts.checkReadKey(ctx, this.config.bucket, args.key);
          }
          return this.getMetadata(ctx, args.key);
        },
      }),
      /**
       * Retrieve all metadata for a given bucket from Convex.
       */
      listMetadata: queryGeneric({
        args: { paginationOpts: paginationOptsValidator },
        returns: paginationReturnValidator(
          v.object({
            ...schema.tables.metadata.validator.fields,
            url: v.string(),
            bucketLink: v.string(),
          }),
        ),
        handler: async (ctx, args) => {
          if (opts?.checkReadBucket) {
            await opts.checkReadBucket(ctx, this.config.bucket);
          }
          return this.listMetadata(
            ctx,
            args.paginationOpts.numItems,
            args.paginationOpts.cursor,
            {
              endCursor: args.paginationOpts.endCursor,
              maximumRowsRead: args.paginationOpts.maximumRowsRead,
              maximumBytesRead: args.paginationOpts.maximumBytesRead,
            },
          );
        },
      }),
      /**
       * Delete an object from R2 and remove its metadata from Convex.
       */
      deleteObject: mutationGeneric({
        args: {
          key: v.string(),
        },
        returns: v.null(),
        handler: async (ctx, args) => {
          if (opts?.checkDelete) {
            await opts.checkDelete(ctx, this.config.bucket, args.key);
          }
          if (opts?.onDelete) {
            await opts.onDelete(ctx, this.config.bucket, args.key);
          }
          await ctx.scheduler.runAfter(0, this.component.lib.deleteObject, {
            key: args.key,
            ...this.config,
          });
        },
      }),
    };
  }
}
