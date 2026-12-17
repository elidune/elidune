#!/usr/bin/env node
/**
 * Prepare raw utoipa `openapi/openapi.json` for TypeScript generators.
 *
 * utoipa sometimes emits:
 * - fully-qualified `$ref` names (`crate.error.ErrorResponse`) while schemas
 *   are registered under short names (`ErrorResponse`)
 * - a bare generic `PaginatedResponse` that references `#/components/schemas/T`
 * - nested types used in schema graphs but not listed in ApiDoc components
 *
 * This script rewrites known aliases, stubs remaining missing schemas, and
 * writes `openapi/openapi.codegen.json` for `pnpm generate:api`.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const inputPath = join(root, 'openapi/openapi.json');
const outputPath = join(root, 'openapi/openapi.codegen.json');

const PREFIXES = [
  'crate.error.',
  'crate.checkout_refusal.',
  'crate.renewal.',
  'crate.features.',
  'crate.models.dto.circulation.',
  'crate.models.dto.weeding.',
  'crate.models.stats_builder.',
  'crate.models.import_report.',
  'crate.models.withdrawal.',
  'crate.models.circulation.',
  'crate.models.deposit.',
  'crate.models.audit.',
  'crate.models.biblio.',
  'crate.models.hold.',
  'crate.models.item.',
  'crate.models.loan.',
  'crate.models.',
  'super.loans.',
  'super.deposit.',
  'super.',
  'crate.',
];

/** @param {unknown} value @param {(ref: string) => string} rewrite */
function walk(value, rewrite) {
  if (Array.isArray(value)) {
    for (const item of value) walk(item, rewrite);
    return;
  }
  if (!value || typeof value !== 'object') return;
  const obj = /** @type {Record<string, unknown>} */ (value);
  if (typeof obj.$ref === 'string' && obj.$ref.startsWith('#/components/schemas/')) {
    const name = obj.$ref.slice('#/components/schemas/'.length);
    const next = rewrite(name);
    if (next !== name) obj.$ref = `#/components/schemas/${next}`;
  }
  for (const child of Object.values(obj)) walk(child, rewrite);
}

function candidates(name, schemas) {
  const out = [];
  for (const prefix of PREFIXES) {
    if (!name.startsWith(prefix)) continue;
    const short = name.slice(prefix.length);
    out.push(short, short.split('.').at(-1));
  }
  out.push(name.split('.').at(-1));
  return [...new Set(out.filter((n) => n && schemas.has(n)))];
}

function collectRefs(node, into = new Set()) {
  if (Array.isArray(node)) {
    for (const item of node) collectRefs(item, into);
    return into;
  }
  if (!node || typeof node !== 'object') return into;
  const obj = /** @type {Record<string, unknown>} */ (node);
  if (typeof obj.$ref === 'string' && obj.$ref.startsWith('#/components/schemas/')) {
    into.add(obj.$ref.slice('#/components/schemas/'.length));
  }
  for (const child of Object.values(obj)) collectRefs(child, into);
  return into;
}

const doc = JSON.parse(readFileSync(inputPath, 'utf8'));
const schemas = doc.components?.schemas ?? {};
const schemaNames = new Set(Object.keys(schemas));

walk(doc, (name) => {
  if (schemaNames.has(name)) return name;
  const mapped = candidates(name, schemaNames);
  return mapped[0] ?? name;
});

// Bare generic envelope from utoipa — keep shape, drop broken `T` item ref.
if (schemas.PaginatedResponse?.properties?.items) {
  schemas.PaginatedResponse.properties.items = {
    type: 'array',
    items: { type: 'object', additionalProperties: true },
    description: 'Page contents (concrete item schema depends on the endpoint)',
  };
}
delete schemas.T;

const missing = [...collectRefs(doc)].filter((name) => !schemaNames.has(name) && name !== 'T');
for (const name of missing.sort()) {
  schemas[name] = {
    type: 'object',
    additionalProperties: true,
    description:
      `Stub schema for codegen: "${name}" is referenced by OpenAPI but not registered in ApiDoc components. Prefer registering the Rust ToSchema type.`,
  };
  schemaNames.add(name);
}

doc.info = {
  ...doc.info,
  description: `${doc.info?.description ?? ''}\n\nNote: openapi.codegen.json may include stub schemas for unresolved $refs; prefer openapi.json from the server as the human/SoT artifact.`.trim(),
};

writeFileSync(outputPath, `${JSON.stringify(doc, null, 2)}\n`);
console.log(
  `Wrote ${outputPath} (stubbed ${missing.length} missing schema refs for codegen)`,
);
