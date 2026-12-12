/**
 * Native `BarcodeDetector` (Shape Detection API): Chrome on Android, some Chromium builds.
 * Uses the platform decoder (ML Kit on Android), far more tolerant of blur and glare than ZXing.
 * Not in the TS DOM lib yet, hence the local types.
 */

type DetectedBarcode = { rawValue: string; format: string };

export interface NativeBarcodeDetector {
  detect(source: CanvasImageSource): Promise<DetectedBarcode[]>;
}

type BarcodeDetectorConstructor = {
  new (options?: { formats: string[] }): NativeBarcodeDetector;
  getSupportedFormats(): Promise<string[]>;
};

/** Library barcodes: items (Code 128/39, Codabar, ITF), books (EAN/UPC/ISBN), patron cards, QR. */
export const LIBRARY_BARCODE_FORMATS = [
  'code_128',
  'code_39',
  'code_93',
  'codabar',
  'itf',
  'ean_13',
  'ean_8',
  'upc_a',
  'upc_e',
  'qr_code',
] as const;

/** A detector for the formats this device supports, or `null` to fall back to ZXing. */
export async function createNativeBarcodeDetector(): Promise<NativeBarcodeDetector | null> {
  const Detector = (globalThis as { BarcodeDetector?: BarcodeDetectorConstructor }).BarcodeDetector;
  if (!Detector) return null;
  try {
    const supported = await Detector.getSupportedFormats();
    const formats = LIBRARY_BARCODE_FORMATS.filter((format) => supported.includes(format));
    return formats.length > 0 ? new Detector({ formats }) : null;
  } catch {
    return null;
  }
}
