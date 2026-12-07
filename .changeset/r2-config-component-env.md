---
"@convex-dev/r2": patch
---

Add optional `R2_BUCKET`, `R2_ENDPOINT`, `R2_ACCESS_KEY_ID` and
`R2_SECRET_ACCESS_KEY` component env vars. When all four are set, the component
uses them in place of the config forwarded by the client. Requires `convex`
1.43.0 or newer. (#107)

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

Existing setups keep working: without the env vars, the component falls back to
the config passed by the client and logs a deprecation warning. To use several
buckets with component env, install the component once per bucket.
