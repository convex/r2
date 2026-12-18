# Changelog

## 0.11.1

### Patch Changes

- Add optional `R2_BUCKET`, `R2_ENDPOINT`, `R2_ACCESS_KEY_ID` and
  `R2_SECRET_ACCESS_KEY` component env vars. When all four are set, the
  component uses them in place of the config forwarded by the client. Requires
  `convex` 1.43.0 or newer. ([#107](https://github.com/convex/r2/issues/107))

  To migrate, bind the env vars in `convex/convex.config.ts`. The `R2` client
  still needs them too, so keep the deployment env vars:

  ```ts
  const app = defineApp({
    env: {
      R2_BUCKET: v.string(),
      R2_ENDPOINT: v.string(),
      R2_ACCESS_KEY_ID: v.string(),
      R2_SECRET_ACCESS_KEY: v.string(),
    },
  });
  app.use(r2, {
    env: {
      R2_BUCKET: app.env.R2_BUCKET,
      R2_ENDPOINT: app.env.R2_ENDPOINT,
      R2_ACCESS_KEY_ID: app.env.R2_ACCESS_KEY_ID,
      R2_SECRET_ACCESS_KEY: app.env.R2_SECRET_ACCESS_KEY,
    },
  });
  ```

  Existing setups keep working: without the env vars, the component falls back
  to the config passed by the client and logs a deprecation warning. To use
  several buckets with component env, install the component once per bucket.

## 0.11.0

### Minor Changes

- Add `@convex-dev/r2/browser`, which exports `uploadWithProgress`, the upload
  that the `react`, `svelte` and `vue` hooks run, for apps on other frameworks.
  ([#101](https://github.com/convex/r2/issues/101))

- Use Convex built-in pagination for `listMetadata`, forward `endCursor` and
  read limits through the public API, and return the registered component API
  from the test helper. Built-in pagination uses opaque cursors instead of the
  prior paginator cursor format, so clients must discard cursors held across the
  upgrade. A query that already paginated cannot call `listMetadata` in the same
  query; mutations are unaffected.
  ([#94](https://github.com/convex/r2/issues/94))

## 0.10.4

- Updates the /test entrypoint for compatibility with convex-test's new
  `defineTestApp` capability.
- Bumps convex peer dependency to ^1.25.4

## 0.10.3

- Update peer dependencies, including widening convex-svelte to include 0.13.0

## 0.10.2

- Improve type compatibility with convex 1.41+ (#66)

## 0.10.1

- Fix Blob uploads broken by SDK auto-checksum

## 0.10.0

- Updated dependencies

## 0.9.2

- Updated dependencies (#41)

## 0.9.1

- Add Vue hooks with `useUploadFile` composable (#28)

## 0.9.0

- Add upload progress tracking via `onProgress` callback in React and Svelte
  hooks  
  (#10)
- Support `cacheControl` option in `store()` method (#21)
- Add clean option names, deprecate env-var-style names (#25)
- Lazy S3Client initialization, rename `r2` getter to `client` (#24)
- Allow set of ContentDisposition (#16)

## 0.8.1

- fix example issues
- use latest component scripts

## 0.8.0

- Adds /test and /\_generated/component.js entrypoints
- Drops commonjs support
- Improves source mapping for generated files
- Changes to a statically generated component API
