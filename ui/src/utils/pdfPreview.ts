import { previewViewport } from '@/utils/eventAttachment';

const RENDER_TIMEOUT_MS = 30_000;

/** The PDF is protected, corrupt, empty or took too long to render. */
export class PdfRenderError extends Error {
  constructor() {
    super('PDF first page could not be rendered');
    this.name = 'PdfRenderError';
  }
}

/**
 * Render page 1 of a PDF as an opaque white PNG, at most 1600 px on the long side
 * (150 dpi, aspect ratio kept, no crop). The canvas export carries no PDF metadata.
 *
 * pdf.js and its worker are loaded on demand, only when a PDF is selected.
 * The browser does the work: the server never parses or renders a PDF.
 */
export async function renderPdfFirstPage(pdf: Uint8Array): Promise<Uint8Array> {
  // `?worker` makes Vite emit the worker as a `.js` asset: nginx's default mime.types has no `.mjs`,
  // and a module worker served as application/octet-stream is refused by browsers.
  const [pdfjs, { default: PdfWorker }] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?worker'),
  ]);
  pdfjs.GlobalWorkerOptions.workerPort ??= new PdfWorker();

  // pdf.js transfers the buffer to its worker: hand it a copy, the original is uploaded later.
  const task = pdfjs.getDocument({
    data: pdf.slice(),
    enableXfa: false,
  });
  const timeout = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error('PDF render timeout')), RENDER_TIMEOUT_MS),
  );
  try {
    return await Promise.race([drawFirstPage(task.promise), timeout]);
  } catch {
    throw new PdfRenderError();
  } finally {
    void task.destroy();
  }
}

async function drawFirstPage(
  loading: Promise<import('pdfjs-dist').PDFDocumentProxy>,
): Promise<Uint8Array> {
  const doc = await loading;
  const page = await doc.getPage(1);
  const natural = page.getViewport({ scale: 1 });
  const { scale, width, height } = previewViewport(natural.width, natural.height);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  await page.render({
    canvas,
    viewport: page.getViewport({ scale }),
    background: '#ffffff',
  }).promise;

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('Canvas export failed');
  return new Uint8Array(await blob.arrayBuffer());
}
