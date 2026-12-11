import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_MARC_FILE_ENCODING,
  isMarcFileEncoding,
  marcFileEncodingLabelKey,
} from './marcImportEncoding.ts';

describe('marcFileEncoding', () => {
  it('defaults to autodetect', () => {
    assert.equal(DEFAULT_MARC_FILE_ENCODING, 'auto');
  });

  it('maps label keys', () => {
    assert.equal(marcFileEncodingLabelKey('iso5426'), 'importMarc.encoding.iso5426');
    assert.equal(isMarcFileEncoding('iso8859-2'), false);
  });

  it('validates known values', () => {
    assert.equal(isMarcFileEncoding('marc8'), true);
    assert.equal(isMarcFileEncoding('latin1'), false);
  });
});
