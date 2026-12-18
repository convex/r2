import { defineApp } from "convex/server";
import { v } from "convex/values";
import r2 from "@convex-dev/r2/convex.config";

const app = defineApp({
  env: {
    R2_BUCKET: v.optional(v.string()),
    R2_ENDPOINT: v.optional(v.string()),
    R2_ACCESS_KEY_ID: v.optional(v.string()),
    R2_SECRET_ACCESS_KEY: v.optional(v.string()),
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

export default app;
