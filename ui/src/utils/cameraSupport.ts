export type CameraBlockReason = 'insecure' | 'no-api';

/** Why live camera (getUserMedia) may be unavailable. */
export function getCameraBlockReason(): CameraBlockReason | null {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return 'no-api';
  }
  if (!window.isSecureContext) {
    return 'insecure';
  }
  if (typeof navigator.mediaDevices?.getUserMedia !== 'function') {
    return 'no-api';
  }
  return null;
}

export function stopMediaStream(stream: MediaStream | null | undefined): void {
  stream?.getTracks().forEach((track) => track.stop());
}

/**
 * Rear camera at HD resolution. Without explicit sizes most phones return 640×480, where a
 * barcode held at reading distance is too small and blurry to decode.
 */
export const BARCODE_CAMERA_CONSTRAINTS: MediaTrackConstraints = {
  facingMode: { ideal: 'environment' },
  width: { ideal: 1280 },
  height: { ideal: 720 },
};

/** True when the stream still delivers frames (an ended stream shows a frozen preview). */
export function isStreamLive(stream: MediaStream | null | undefined): stream is MediaStream {
  return !!stream?.getVideoTracks().some((track) => track.readyState === 'live');
}

/**
 * Ask for continuous autofocus where the browser exposes it (Chrome on Android). Many phones
 * otherwise keep a fixed focus set for distant subjects, so close-up barcodes stay blurred.
 * Best effort: unsupported constraints are ignored.
 */
export async function enableContinuousFocus(stream: MediaStream): Promise<void> {
  const track = stream.getVideoTracks()[0];
  if (!track || typeof track.getCapabilities !== 'function') return;
  const capabilities = track.getCapabilities() as MediaTrackCapabilities & { focusMode?: string[] };
  if (!capabilities.focusMode?.includes('continuous')) return;
  try {
    await track.applyConstraints({ advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet] });
  } catch {
    // Not fatal: decoding still works, only less reliably up close.
  }
}

/** Request camera within a user-gesture handler (required on mobile browsers). */
export async function requestCameraStream(): Promise<MediaStream> {
  const blockReason = getCameraBlockReason();
  if (blockReason) {
    throw new Error(blockReason);
  }

  try {
    return await navigator.mediaDevices.getUserMedia({ video: BARCODE_CAMERA_CONSTRAINTS });
  } catch (error) {
    // A refused permission will be refused again: only retry for constraint/device errors.
    if (error instanceof DOMException && (error.name === 'NotAllowedError' || error.name === 'SecurityError')) {
      throw error;
    }
    return navigator.mediaDevices.getUserMedia({ video: true });
  }
}
