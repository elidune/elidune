import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createNativeBarcodeDetector } from './nativeBarcodeDetector';

const g = globalThis as { BarcodeDetector?: unknown };

test('createNativeBarcodeDetector returns null without the API', async () => {
  delete g.BarcodeDetector;
  assert.equal(await createNativeBarcodeDetector(), null);
});

test('createNativeBarcodeDetector keeps only library formats the device supports', async () => {
  let requested: string[] = [];
  g.BarcodeDetector = class {
    static async getSupportedFormats() {
      return ['aztec', 'ean_13', 'codabar', 'pdf417'];
    }
    constructor(options: { formats: string[] }) {
      requested = options.formats;
    }
    async detect() {
      return [];
    }
  };
  assert.notEqual(await createNativeBarcodeDetector(), null);
  assert.deepEqual(requested, ['codabar', 'ean_13']);
  delete g.BarcodeDetector;
});

test('createNativeBarcodeDetector falls back when no library format is supported', async () => {
  g.BarcodeDetector = class {
    static async getSupportedFormats() {
      return ['aztec'];
    }
  };
  assert.equal(await createNativeBarcodeDetector(), null);
  delete g.BarcodeDetector;
});
