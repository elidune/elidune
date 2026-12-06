import type { EventAttachmentInput } from '@/types';

/** Hint for the file picker only: the server decides from the content. */
export const EVENT_ATTACHMENT_ACCEPT = 'image/png,image/jpeg,image/webp,application/pdf';
/** Per file, matching the server limit. */
export const MAX_EVENT_ATTACHMENT_BYTES = 10 * 1024 * 1024;
/** Long side of the image sent to the server (a PDF page is rendered at most this large). */
export const MAX_PREVIEW_LONG_SIDE_PX = 1600;
export const PDF_RENDER_DPI = 150;
export const MAX_ALT_TEXT_CHARS = 500;

const PDF_POINTS_PER_INCH = 72;

export type AttachmentKind = 'png' | 'jpeg' | 'webp' | 'pdf';

export type AttachmentClassification =
  | { ok: true; kind: AttachmentKind }
  | { ok: false; reason: 'unsupported' | 'too_large' | 'empty' };

function startsWith(bytes: Uint8Array, signature: readonly number[], offset = 0): boolean {
  return (
    bytes.length >= offset + signature.length && signature.every((b, i) => bytes[offset + i] === b)
  );
}

const ascii = (text: string): number[] => Array.from(text, (c) => c.charCodeAt(0));

/** Type from the leading bytes, like the server. The file name and `File.type` play no part. */
export function sniffAttachmentKind(bytes: Uint8Array): AttachmentKind | null {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'jpeg';
  if (startsWith(bytes, ascii('RIFF')) && startsWith(bytes, ascii('WEBP'), 8)) return 'webp';
  if (startsWith(bytes, ascii('%PDF-'))) return 'pdf';
  return null;
}

export function classifyAttachment(bytes: Uint8Array): AttachmentClassification {
  if (bytes.length === 0) return { ok: false, reason: 'empty' };
  if (bytes.length > MAX_EVENT_ATTACHMENT_BYTES) return { ok: false, reason: 'too_large' };
  const kind = sniffAttachmentKind(bytes);
  return kind ? { ok: true, kind } : { ok: false, reason: 'unsupported' };
}

/**
 * Canvas size for page 1 of a PDF: 150 dpi, then scaled down so the long side is at most
 * 1600 px. Aspect ratio kept, no crop, never upscaled beyond 150 dpi.
 */
export function previewViewport(
  widthPt: number,
  heightPt: number,
): { scale: number; width: number; height: number } {
  if (!(widthPt > 0) || !(heightPt > 0) || !Number.isFinite(widthPt + heightPt)) {
    throw new Error('Invalid PDF page size');
  }
  const scale = Math.min(
    PDF_RENDER_DPI / PDF_POINTS_PER_INCH,
    MAX_PREVIEW_LONG_SIDE_PX / Math.max(widthPt, heightPt),
  );
  const clamp = (v: number) => Math.min(MAX_PREVIEW_LONG_SIDE_PX, Math.max(1, Math.round(v)));
  return { scale, width: clamp(widthPt * scale), height: clamp(heightPt * scale) };
}

/** Chunked: `String.fromCharCode(...bytes)` overflows the stack on large files. */
export function bytesToBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

/** `<base name>.png` for the page rendered from `pdfName` (no path, extension replaced). */
export function pngFileName(pdfName: string): string {
  const base = pdfName.split(/[\\/]/).pop() ?? '';
  const stem = base.replace(/\.[^.]*$/, '').trim();
  return `${stem || 'attachment'}.png`;
}

export type AltTextProblem = 'required' | 'too_long';

/** Alt text is mandatory when the image comes from a PDF (the text is lost in the image). */
export function altTextProblem(fromPdf: boolean, altText: string): AltTextProblem | null {
  const text = altText.trim();
  if ([...text].length > MAX_ALT_TEXT_CHARS) return 'too_long';
  return fromPdf && text === '' ? 'required' : null;
}

export interface AttachmentDraft {
  fileName: string;
  imageBytes: Uint8Array;
  /** Original PDF when `imageBytes` is its first page. */
  pdf?: { fileName: string; bytes: Uint8Array };
  altText?: string;
}

/** Create/update payload (camelCase, Base64 without a `data:` prefix). */
export function buildAttachmentInput(draft: AttachmentDraft): EventAttachmentInput {
  const altText = (draft.altText ?? '').trim();
  const problem = altTextProblem(draft.pdf !== undefined, altText);
  if (problem) throw new Error(`Invalid alt text: ${problem}`);
  const kind = sniffAttachmentKind(draft.imageBytes);
  const input: EventAttachmentInput = {
    fileName: draft.fileName,
    mimeType: kind === 'jpeg' ? 'image/jpeg' : kind === 'webp' ? 'image/webp' : 'image/png',
    dataBase64: bytesToBase64(draft.imageBytes),
  };
  if (draft.pdf) {
    input.pdf = { fileName: draft.pdf.fileName, dataBase64: bytesToBase64(draft.pdf.bytes) };
  }
  if (altText) input.altText = altText;
  return input;
}

export function base64ToDataUrl(base64: string, mimeType: string): string {
  return `data:${mimeType};base64,${base64}`;
}

export function isImageMime(mime?: string | null): boolean {
  return !!mime && mime.startsWith('image/');
}
