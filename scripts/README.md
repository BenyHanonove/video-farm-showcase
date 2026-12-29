# Owner Scripts

One-off tools run by the owner with an admin AWS profile.

| Script | Purpose |
| --- | --- |
| `bootstrapCi` | GitHub OIDC deploy roles and the per-service permissions boundaries |
| `createAdmin`, `enrollMfa`, `revokeOwner` | Manage the single user |
| `buildRenderAmi`, `buildRenderWorker` | Prepare the render machine image and worker bundle |
| `setModelDefaults` | Set stage-wide default models |
| `verifyServiceIam`, `verifyFleetIam` | Simulate IAM policies to prove isolation |
