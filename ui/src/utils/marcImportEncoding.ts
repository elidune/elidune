/** `auto`: the server decodes each record with the encoding it declares (UNIMARC 100$a, MARC21 leader/09). */
export type MarcFileEncoding =
  | 'auto'
  | 'utf8'
  | 'marc8'
  | 'iso5426';

export const DEFAULT_MARC_FILE_ENCODING: MarcFileEncoding = 'auto';

export const MARC_FILE_ENCODINGS: MarcFileEncoding[] = [
  'auto',
  'utf8',
  'marc8',
  'iso5426',
];

export function isMarcFileEncoding(value: string): value is MarcFileEncoding {
  return (MARC_FILE_ENCODINGS as string[]).includes(value);
}

/** i18n key under `importMarc.encoding.*` */
export function marcFileEncodingLabelKey(encoding: MarcFileEncoding): string {
  return `importMarc.encoding.${encoding.replace(/-/g, '_')}`;
}
