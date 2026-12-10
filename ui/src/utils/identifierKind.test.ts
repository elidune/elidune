import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { identifierKind, identifierLabelKey } from './isbnCheck.ts';
import de from '../locales/de/translation.json' with { type: 'json' };
import en from '../locales/en/translation.json' with { type: 'json' };
import es from '../locales/es/translation.json' with { type: 'json' };
import fr from '../locales/fr/translation.json' with { type: 'json' };

describe('identifierKind (mirrors server identifier_kind)', () => {
  it('labels 978/979 and ISBN-10 as ISBN', () => {
    assert.equal(identifierKind('978-2-07-040850-4'), 'isbn');
    assert.equal(identifierKind('9791234567896'), 'isbn');
    assert.equal(identifierKind('2-07-040850-7'), 'isbn');
    assert.equal(identifierKind('080442957X'), 'isbn');
  });

  it('labels another EAN-13, such as a DVD code starting with 3, as EAN', () => {
    assert.equal(identifierKind('3012345678902'), 'ean');
    assert.equal(identifierKind('3 012345 678902'), 'ean');
  });

  it('labels a 12-digit UPC-A as UPC', () => {
    assert.equal(identifierKind('036000291452'), 'upc');
  });

  it('falls back to ISBN for empty or malformed values', () => {
    assert.equal(identifierKind(''), 'isbn');
    assert.equal(identifierKind(null), 'isbn');
    assert.equal(identifierKind('12345'), 'isbn');
  });

  it('maps to an i18n key', () => {
    assert.equal(identifierLabelKey('3012345678902'), 'identifierKind.ean');
  });
});


describe('identifierKind labels in the 4 locales', () => {
  const expected = { isbn: 'ISBN', ean: 'EAN', upc: 'UPC', list: 'ISBN / EAN' };
  for (const [locale, dict] of Object.entries({ de, en, es, fr })) {
    it(`defines identifierKind.* in ${locale}`, () => {
      assert.deepEqual((dict as { identifierKind?: unknown }).identifierKind, expected);
    });
  }
});
