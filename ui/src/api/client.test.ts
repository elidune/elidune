import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { API_V1_BASE } from './client';

describe('openApi client adapter', () => {
  it('uses the versioned API base path', () => {
    assert.equal(API_V1_BASE, '/api/v1');
  });
});
