# OpenAPI → TypeScript client (spike)

## Source of truth

- **Server utoipa `ApiDoc`** (`server/src/api/openapi.rs`) is the HTTP contract SoT.
- Runtime schema: `GET /api-docs/openapi.json` (when OpenAPI is enabled).
- Committed export: `openapi.json` in this folder (no DB required to regenerate).

## Regenerate

From the **repository root**:

```bash
# 1. Export schema from Rust (writes ui/openapi/openapi.json)
just server-export-openapi
# or: cd server && cargo run -- export-openapi ../ui/openapi/openapi.json

# 2. Sanitize unresolved $refs + generate TS types
cd ui && pnpm generate:api
```

`pnpm generate:api` runs:

1. `scripts/prepare-openapi-for-codegen.mjs` → `openapi.codegen.json` (gitignored)
2. `openapi-typescript` → `src/api/generated/schema.d.ts`

## Thin adapter

`src/api/client.ts` wraps `openapi-fetch` with:

- `baseUrl: '/api/v1'`
- Bearer token from `localStorage` (`token` key, same as `ApiService`)

**Do not** delete or wholesale replace `src/services/api.ts` in this spike. Migrate call sites domain-by-domain.

Example (health only):

```ts
import { getHealthGenerated } from '../api/client';
const health = await getHealthGenerated();
```

## Residual gaps

- Nested component schemas still missing from `ApiDoc` (~50 types) are **stubbed** for codegen only (`additionalProperties: true`). Prefer registering the Rust `ToSchema` types over relying on stubs.
- Some utoipa `$ref`s use fully-qualified names (`crate.error.ErrorResponse`); the prepare script remaps known aliases to short schema names.
- Bare generic `PaginatedResponse` / `T` is rewritten for codegen; prefer concrete `PaginatedResponse<…>` schemas already listed in ApiDoc.
- SSE (`GET /events/stream`) is documented as `text/event-stream` (not JSON). Generators that assume JSON bodies will not drive EventSource for you — keep a hand wrapper.
- Cover images and other binary/blob routes need hand helpers (same as today’s ApiService).
- SSE payload JSON keys are still snake_case on the wire (historical); other public JSON uses camelCase.
