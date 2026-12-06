import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { hasCustomArchiveMagic, suggestedDumpFilename } from './blobDownload.ts';

describe('database archive helpers', () => {
  it('names downloads as custom-format archives', () => {
    assert.match(suggestedDumpFilename(), /^elidune-db-dump-\d{8}T\d{6}Z\.dump$/);
  });

  it('recognises the pg_dump custom-format header', () => {
    assert.equal(hasCustomArchiveMagic(new TextEncoder().encode('PGDMP\u0001')), true);
    assert.equal(hasCustomArchiveMagic(new TextEncoder().encode('-- PostgreSQL dump')), false);
    assert.equal(hasCustomArchiveMagic(new Uint8Array()), false);
  });
});
