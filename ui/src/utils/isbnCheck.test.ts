import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { cleanIsbn, isbnCheckState, isReliableIsbn } from './isbnCheck.ts';

describe('cleanIsbn', () => {
  it('strips separators, the ISBN prefix and qualifiers', () => {
    assert.equal(cleanIsbn('978-2-07-040850-4'), '9782070408504');
    assert.equal(cleanIsbn(' ISBN 2 07 040850 x (br.) '), '207040850X');
  });
});

describe('isbnCheckState', () => {
  it('accepts a valid ISBN-13 and ISBN-10, formatted or not', () => {
    assert.equal(isbnCheckState('978-2-07-040850-4'), 'ok');
    assert.equal(isbnCheckState('2-07-040850-7'), 'ok');
    assert.equal(isbnCheckState('080442957X'), 'ok');
  });

  it('flags a wrong check digit without calling the value malformed', () => {
    assert.equal(isbnCheckState('9782070408505'), 'badCheckDigit');
    assert.equal(isbnCheckState('2070408508'), 'badCheckDigit');
  });

  it('flags malformed values, including several glued ISBNs', () => {
    assert.equal(isbnCheckState('12345'), 'badFormat');
    assert.equal(isbnCheckState('08044295X7'), 'badFormat');
    assert.equal(isbnCheckState('9782070408504'.repeat(2)), 'badFormat');
  });

  it('treats a blank field as empty', () => {
    assert.equal(isbnCheckState('   '), 'empty');
  });
});

describe('isReliableIsbn', () => {
  it('is true only for a well formed ISBN with a correct check digit', () => {
    assert.equal(isReliableIsbn('978-2-07-040850-4'), true);
    assert.equal(isReliableIsbn('9782070408505'), false);
    assert.equal(isReliableIsbn('12345'), false);
    assert.equal(isReliableIsbn(''), false);
  });
});

describe('commercial codes (DVD, CD)', () => {
  it('accepts an EAN-13 that is not an ISBN, such as a DVD code starting with 3', () => {
    assert.equal(isbnCheckState('3012345678902'), 'ok');
    assert.equal(isbnCheckState('3012345678903'), 'badCheckDigit');
  });

  it('accepts a 12-digit UPC-A and checks its key', () => {
    assert.equal(isbnCheckState('0 36000 29145 2'), 'ok');
    assert.equal(isbnCheckState('036000291453'), 'badCheckDigit');
    assert.equal(isReliableIsbn('036000291452'), true);
  });

  it('still rejects EAN-8', () => {
    assert.equal(isbnCheckState('96385074'), 'badFormat');
  });
});
