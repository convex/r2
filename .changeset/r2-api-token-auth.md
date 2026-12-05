---
"@convex-dev/r2": minor
---

Accept a Cloudflare API token instead of an S3 key pair. Set
`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_API_TOKEN_ID` and `CLOUDFLARE_ACCOUNT_ID`,
or pass `apiToken`, `apiTokenId` and `accountId` to the `R2` constructor. The
component derives the S3 key pair from the token, so presigned URLs keep
working. An S3 key pair still takes precedence when both are set. (#106)
