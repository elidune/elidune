/**
 * ISBN format and check-digit rules, the same as the server (`models/isbn.rs`):
 * 10 characters (digits, trailing `X`), 13 digits (ISBN-13 or any other EAN-13, e.g. a DVD
 * or CD barcode) or 12 digits (UPC-A) after stripping separators. EAN-8 is rejected.
 * A wrong check digit is a warning, never an error.
 */

export type IsbnCheckState = 'empty' | 'ok' | 'badCheckDigit' | 'badFormat';

/** Drop `(qualifiers)`, the `ISBN` prefix and every non-alphanumeric character. */
export function cleanIsbn(raw: string): string {
  const kept = raw
    .replace(/\([^)]*\)?/g, '')
    .replace(/[^0-9A-Za-z]/g, '')
    .toUpperCase();
  return kept.startsWith('ISBN') ? kept.slice(4) : kept;
}

function isbn13CheckOk(s: string): boolean {
  const sum = [...s].reduce((acc, c, i) => acc + Number(c) * (i % 2 === 0 ? 1 : 3), 0);
  return sum % 10 === 0;
}

function isbn10CheckOk(s: string): boolean {
  const sum = [...s].reduce((acc, c, i) => acc + (c === 'X' ? 10 : Number(c)) * (10 - i), 0);
  return sum % 11 === 0;
}

export function isbnCheckState(raw: string): IsbnCheckState {
  const s = cleanIsbn(raw);
  if (s === '') return 'empty';
  if (/^\d{13}$/.test(s)) return isbn13CheckOk(s) ? 'ok' : 'badCheckDigit';
  if (/^\d{9}[\dX]$/.test(s)) return isbn10CheckOk(s) ? 'ok' : 'badCheckDigit';
  if (/^\d{12}$/.test(s)) return isbn13CheckOk(`0${s}`) ? 'ok' : 'badCheckDigit';
  return 'badFormat';
}

/** True when the value can be used for duplicate detection and Z39.50 searches. */
export function isReliableIsbn(raw: string): boolean {
  return isbnCheckState(raw) === 'ok';
}

/**
 * Kind of the identifier stored in the `isbn` field, the same rule as the server
 * (`models/isbn.rs`, `identifier_kind`): 12 digits is a UPC-A, 13 digits outside 978/979 is
 * an EAN-13, everything else (978/979, ISBN-10, empty, malformed) is labelled ISBN.
 */
export type IdentifierKind = 'isbn' | 'ean' | 'upc';

export function identifierKind(raw: string | null | undefined): IdentifierKind {
  const s = cleanIsbn(raw ?? '');
  if (s.length === 12 && /^\d{12}$/.test(s)) return 'upc';
  if (/^\d{13}$/.test(s) && !s.startsWith('978') && !s.startsWith('979')) return 'ean';
  return 'isbn';
}

/** i18n key of the label for one known value ("ISBN", "EAN" or "UPC"). */
export function identifierLabelKey(raw: string | null | undefined): string {
  return `identifierKind.${identifierKind(raw)}`;
}
