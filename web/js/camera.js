// WallSnap shared camera module (v0.2.1). Every live-camera entry point goes through openCamera().
// Rear camera preferred, then any camera. Never fails silently: always resolves a stream or throws a CameraError
// with a plain-English message the UI shows next to Retry and Upload buttons.

export class CameraError extends Error {
  constructor(code, message, cause) { super(message); this.name = 'CameraError'; this.code = code; this.cause = cause; }
}

const MESSAGES = {
  insecure: 'The camera only works on a secure (https) page. Open WallSnap from its https link.',
  unsupported: 'This browser cannot open the camera. Try Chrome, or upload a photo instead.',
  policy: 'This page is not allowed to use the camera here. Open WallSnap directly in Chrome, or upload a photo.',
  denied: 'Camera access is blocked. Tap the lock icon next to the address, allow Camera, then tap Retry.',
  notfound: 'No camera was found on this device. Upload a photo instead.',
  busy: 'The camera is busy in another app. Close other camera apps, then tap Retry.',
  timeout: 'The camera did not respond. Check for a permission prompt, then tap Retry.',
  unknown: 'The camera could not start. Tap Retry, or upload a photo instead.',
};

export function cameraMessage(code) { return MESSAGES[code] || MESSAGES.unknown; }

function policyAllowsCamera(doc) {
  try {
    const p = doc.permissionsPolicy || doc.featurePolicy;
    if (p && typeof p.allowsFeature === 'function') return p.allowsFeature('camera');
  } catch {}
  return true;
}

function codeFor(err) {
  const n = err && err.name;
  if (n === 'NotAllowedError' || n === 'PermissionDeniedError' || n === 'SecurityError') return 'denied';
  if (n === 'NotFoundError' || n === 'DevicesNotFoundError') return 'notfound';
  if (n === 'NotReadableError' || n === 'TrackStartError' || n === 'AbortError') return 'busy';
  return 'unknown';
}

function withTimeout(promise, ms) {
  let t;
  return Promise.race([
    promise.finally(() => clearTimeout(t)),
    new Promise((_, rej) => { t = setTimeout(() => rej(new CameraError('timeout', MESSAGES.timeout)), ms); }),
  ]);
}

// Constraint ladder: rear + HD, rear only, any camera.
export const CONSTRAINT_LADDER = [
  { video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false },
  { video: { facingMode: { ideal: 'environment' } }, audio: false },
  { video: true, audio: false },
];

export async function openCamera({ nav = navigator, win = window, doc = document, timeoutMs = 12000 } = {}) {
  if (win.isSecureContext === false) throw new CameraError('insecure', MESSAGES.insecure);
  if (!nav.mediaDevices || typeof nav.mediaDevices.getUserMedia !== 'function') throw new CameraError('unsupported', MESSAGES.unsupported);
  if (!policyAllowsCamera(doc)) throw new CameraError('policy', MESSAGES.policy);
  let last;
  for (const c of CONSTRAINT_LADDER) {
    try {
      return await withTimeout(nav.mediaDevices.getUserMedia(c), timeoutMs);
    } catch (err) {
      if (err instanceof CameraError) throw err;
      last = err;
      const code = codeFor(err);
      // Permission or no-device errors will not change with looser constraints.
      if (code === 'denied' || code === 'notfound') throw new CameraError(code, MESSAGES[code], err);
    }
  }
  const code = codeFor(last);
  throw new CameraError(code, MESSAGES[code], last);
}

export function stopStream(stream) {
  if (stream) stream.getTracks().forEach((t) => { try { t.stop(); } catch {} });
}

// Attach a stream to a <video> and wait until frames arrive (or 4 s pass).
export async function attachStream(video, stream) {
  video.muted = true;
  video.setAttribute('playsinline', '');
  video.srcObject = stream;
  try { await video.play(); } catch {}
  if (video.videoWidth) return;
  await new Promise((res) => {
    const done = () => { clearTimeout(t); video.removeEventListener('loadedmetadata', done); res(); };
    const t = setTimeout(done, 4000);
    video.addEventListener('loadedmetadata', done);
  });
}
