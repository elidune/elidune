import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { fieldAnchorId, groupWarningsByField } from './fieldAnchors.ts';

describe('field anchors', () => {
  it('builds a stable id per form and field', () => {
    assert.equal(fieldAnchorId('biblio-create-form', 'isbn'), 'biblio-create-form-field-isbn');
  });

  it('groups warnings by field in order of first appearance', () => {
    const groups = groupWarningsByField([
      { field: 'isbn', code: 'a' },
      { field: 'title', code: 'b' },
      { field: 'isbn', code: 'c' },
    ]);
    assert.deepEqual(
      groups.map((g) => [g.field, g.warnings.map((w) => w.code)]),
      [
        ['isbn', ['a', 'c']],
        ['title', ['b']],
      ],
    );
  });
});
