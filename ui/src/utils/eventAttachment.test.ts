import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import de from '../locales/de/translation.json' with { type: 'json' };
import en from '../locales/en/translation.json' with { type: 'json' };
import es from '../locales/es/translation.json' with { type: 'json' };
import fr from '../locales/fr/translation.json' with { type: 'json' };
import {
  EVENT_ATTACHMENT_ACCEPT,
  MAX_EVENT_ATTACHMENT_BYTES,
  MAX_PREVIEW_LONG_SIDE_PX,
  altTextProblem,
  buildAttachmentInput,
  bytesToBase64,
  classifyAttachment,
  pngFileName,
  previewViewport,
  sniffAttachmentKind,
} from './eventAttachment';

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
const WEBP = new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 ');
const PDF = new TextEncoder().encode('%PDF-1.7\n%%EOF');
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>');

describe('sniffAttachmentKind', () => {
  it('recognises PNG, JPEG, WebP and PDF from the content', () => {
    assert.equal(sniffAttachmentKind(PNG), 'png');
    assert.equal(sniffAttachmentKind(JPEG), 'jpeg');
    assert.equal(sniffAttachmentKind(WEBP), 'webp');
    assert.equal(sniffAttachmentKind(PDF), 'pdf');
  });

  it('rejects SVG, text, truncated signatures and empty input', () => {
    assert.equal(sniffAttachmentKind(SVG), null);
    assert.equal(sniffAttachmentKind(new TextEncoder().encode('hello')), null);
    assert.equal(sniffAttachmentKind(new TextEncoder().encode('%PDF')), null);
    assert.equal(sniffAttachmentKind(new TextEncoder().encode(' %PDF-1.4')), null);
    assert.equal(sniffAttachmentKind(new Uint8Array()), null);
  });
});

describe('classifyAttachment', () => {
  it('accepts supported content whatever the file name claims', () => {
    assert.deepEqual(classifyAttachment(PDF), { ok: true, kind: 'pdf' });
    assert.deepEqual(classifyAttachment(PNG), { ok: true, kind: 'png' });
  });

  it('refuses SVG, empty and oversized files', () => {
    assert.deepEqual(classifyAttachment(SVG), { ok: false, reason: 'unsupported' });
    assert.deepEqual(classifyAttachment(new Uint8Array()), { ok: false, reason: 'empty' });
    const big = new Uint8Array(MAX_EVENT_ATTACHMENT_BYTES + 1);
    big.set(PDF);
    assert.deepEqual(classifyAttachment(big), { ok: false, reason: 'too_large' });
  });
});

describe('previewViewport', () => {
  it('renders an A4 page at 150 dpi then caps the long side at 1600 px', () => {
    const v = previewViewport(595, 842);
    assert.equal(v.height, MAX_PREVIEW_LONG_SIDE_PX);
    assert.equal(v.width, 1131);
    assert.ok(Math.abs(v.scale - 1600 / 842) < 1e-9);
  });

  it('caps a landscape page on its width and keeps the aspect ratio', () => {
    const v = previewViewport(842, 595);
    assert.equal(v.width, 1600);
    assert.equal(v.height, 1131);
  });

  it('never exceeds 150 dpi for a small page', () => {
    const v = previewViewport(200, 100);
    assert.ok(Math.abs(v.scale - 150 / 72) < 1e-9);
    assert.equal(v.width, 417);
    assert.equal(v.height, 208);
  });

  it('always stays within the cap, even for huge or odd pages', () => {
    for (const [w, h] of [[14400, 14400], [5000, 10], [10, 5000], [1, 1]] as const) {
      const v = previewViewport(w, h);
      assert.ok(Math.max(v.width, v.height) <= MAX_PREVIEW_LONG_SIDE_PX, `${w}x${h}`);
      assert.ok(v.width >= 1 && v.height >= 1, `${w}x${h}`);
    }
  });

  it('refuses a degenerate page size', () => {
    assert.throws(() => previewViewport(0, 842));
    assert.throws(() => previewViewport(Number.NaN, 842));
  });
});

describe('bytesToBase64', () => {
  it('matches Buffer for small and large inputs', () => {
    for (const size of [0, 1, 2, 3, 100, 0x8000 + 5, 300_000]) {
      const bytes = Uint8Array.from({ length: size }, (_, i) => (i * 31) % 256);
      assert.equal(bytesToBase64(bytes), Buffer.from(bytes).toString('base64'), `${size}`);
    }
  });
});

describe('pngFileName', () => {
  it('replaces the extension and strips any path', () => {
    assert.equal(pngFileName('Programme 2026.pdf'), 'Programme 2026.png');
    assert.equal(pngFileName('C:\\docs\\affiche.final.PDF'), 'affiche.final.png');
    assert.equal(pngFileName('noext'), 'noext.png');
    assert.equal(pngFileName('.pdf'), 'attachment.png');
  });
});

describe('altTextProblem', () => {
  it('is mandatory when the image comes from a PDF', () => {
    assert.equal(altTextProblem(true, ''), 'required');
    assert.equal(altTextProblem(true, '   '), 'required');
    assert.equal(altTextProblem(true, 'Concert on 12 June'), null);
  });

  it('is optional for a plain image but always capped at 500 characters', () => {
    assert.equal(altTextProblem(false, ''), null);
    assert.equal(altTextProblem(false, 'é'.repeat(500)), null);
    assert.equal(altTextProblem(false, 'é'.repeat(501)), 'too_long');
    assert.equal(altTextProblem(true, 'é'.repeat(501)), 'too_long');
  });
});

describe('buildAttachmentInput', () => {
  it('sends a plain image with its trimmed alt text', () => {
    const input = buildAttachmentInput({ fileName: 'a.png', imageBytes: PNG, altText: '  Poster ' });
    assert.deepEqual(input, {
      fileName: 'a.png',
      mimeType: 'image/png',
      dataBase64: Buffer.from(PNG).toString('base64'),
      altText: 'Poster',
    });
  });

  it('omits an empty alt text', () => {
    const input = buildAttachmentInput({ fileName: 'a.png', imageBytes: PNG, altText: ' ' });
    assert.equal('altText' in input, false);
    assert.equal('pdf' in input, false);
  });

  it('pairs the rendered page with the original PDF', () => {
    const input = buildAttachmentInput({
      fileName: 'Programme.png',
      imageBytes: PNG,
      pdf: { fileName: 'Programme.pdf', bytes: PDF },
      altText: 'Programme',
    });
    assert.equal(input.pdf?.fileName, 'Programme.pdf');
    assert.equal(input.pdf?.dataBase64, Buffer.from(PDF).toString('base64'));
    assert.equal(input.altText, 'Programme');
  });

  it('refuses a PDF without alt text', () => {
    assert.throws(() =>
      buildAttachmentInput({
        fileName: 'p.png',
        imageBytes: PNG,
        pdf: { fileName: 'p.pdf', bytes: PDF },
        altText: ' ',
      }),
    );
  });
});

describe('file input and locales', () => {
  it('restricts the picker to PNG, JPEG, WebP and PDF', () => {
    assert.equal(EVENT_ATTACHMENT_ACCEPT, 'image/png,image/jpeg,image/webp,application/pdf');
  });

  it('defines the attachment messages in every locale', () => {
    const keys = [
      'attachmentHelp',
      'attachmentUnsupported',
      'attachmentTooLarge',
      'attachmentEmpty',
      'attachmentPdfRenderFailed',
      'attachmentConverting',
      'attachmentAltText',
      'attachmentAltTextHelp',
      'attachmentAltTextRequired',
      'attachmentAltTextTooLong',
      'attachmentPdfDownload',
      'attachmentPdfKept',
    ];
    for (const [name, locale] of Object.entries({ de, en, es, fr })) {
      const events = (locale as unknown as { events: Record<string, string> }).events;
      for (const key of keys) {
        assert.ok(events[key], `${name}: events.${key}`);
      }
      const apiCode = (locale as unknown as { errors: { apiCode: Record<string, string> } }).errors.apiCode;
      for (const code of [
        'attachment_unsupported_type',
        'attachment_invalid',
        'attachment_too_large',
        'attachment_alt_text_required',
      ]) {
        assert.ok(apiCode[code], `${name}: errors.apiCode.${code}`);
      }
    }
  });
});
