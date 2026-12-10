// WallSnap measurement math. Pure functions, no DOM. Works in the browser and in Node tests.
// Internal unit: inches.

export const REF_PRESETS = [
  { id: 'door', label: 'Standard door (80 in tall)', inches: 80 },
  { id: 'letter', label: 'Letter paper, long side (11 in)', inches: 11 },
  { id: 'card', label: 'Credit card, long side (3.37 in)', inches: 3.37 },
  { id: 'custom', label: 'Custom size', inches: null },
];

export function dist2(a, b) {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export function dist3(a, b) {
  return Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
}

/** Horizontal distance (ignores the vertical axis, y up). */
export function distHorizontal(a, b) {
  return Math.hypot(b.x - a.x, b.z - a.z);
}

/**
 * Scale from a reference object of known size.
 * refA, refB: the two tapped ends of the reference, in image pixels.
 * Returns inches per pixel.
 */
export function scaleFromReference(refA, refB, refInches) {
  const px = dist2(refA, refB);
  if (!(px > 0)) throw new Error('Reference points must be different.');
  if (!(refInches > 0)) throw new Error('Reference size must be greater than zero.');
  return refInches / px;
}

/** Length in inches between two tapped points, given inches per pixel. */
export function measurePx(pA, pB, inchesPerPixel) {
  return dist2(pA, pB) * inchesPerPixel;
}

/**
 * Convert inches to feet + inches, rounded to the nearest 1/4 inch.
 * 11 ft 12 in carries over to 12 ft 0 in.
 */
export function toFtIn(inches, step = 0.25) {
  if (!Number.isFinite(inches)) return { feet: 0, inches: 0, fraction: 0, totalInches: 0 };
  const sign = inches < 0 ? -1 : 1;
  let q = Math.round(Math.abs(inches) / step) * step;
  q = Math.round(q * 1000) / 1000;
  let feet = Math.floor(q / 12);
  let rem = Math.round((q - feet * 12) * 1000) / 1000;
  if (rem >= 12) { feet += 1; rem -= 12; }
  const whole = Math.floor(rem);
  const frac = Math.round((rem - whole) * 4) / 4;
  return { sign, feet, inches: whole, fraction: frac, totalInches: sign * q };
}

const FRAC = { 0.25: '1/4', 0.5: '1/2', 0.75: '3/4' };

/** Format inches as e.g. 12' 4 1/2". */
export function formatFtIn(inches, step = 0.25) {
  if (!Number.isFinite(inches) || inches == null) return '—';
  const v = toFtIn(inches, step);
  let inchPart = String(v.inches);
  if (v.fraction) inchPart = (v.inches ? v.inches + ' ' : '') + FRAC[v.fraction];
  return (v.sign < 0 ? '-' : '') + v.feet + "' " + inchPart + '"';
}

export function sqInToSqFt(sqIn) {
  return sqIn / 144;
}

export function rectAreaSqFt(lengthIn, widthIn) {
  if (!(lengthIn > 0) || !(widthIn > 0)) return null;
  return (lengthIn * widthIn) / 144;
}

/** Shoelace area of a polygon of {x,z} points (inches). */
export function polygonAreaSqFt(points) {
  if (!points || points.length < 3) return null;
  let s = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    s += a.x * b.z - b.x * a.z;
  }
  return Math.abs(s) / 2 / 144;
}

/** Perpendicular distance from point p to the plane through a, b, c (same units). */
export function planeDistance(p, a, b, c) {
  const u = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
  const v = { x: c.x - a.x, y: c.y - a.y, z: c.z - a.z };
  const n = {
    x: u.y * v.z - u.z * v.y,
    y: u.z * v.x - u.x * v.z,
    z: u.x * v.y - u.y * v.x,
  };
  const len = Math.hypot(n.x, n.y, n.z);
  if (!(len > 0)) return null;
  const w = { x: p.x - a.x, y: p.y - a.y, z: p.z - a.z };
  return Math.abs(n.x * w.x + n.y * w.y + n.z * w.z) / len;
}

const avg = (arr) => {
  const v = arr.filter((x) => Number.isFinite(x) && x > 0);
  return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null;
};

/**
 * Combine measured walls (in walking order around the room) into a room.
 * walls: [{ lengthIn, heightIn }]
 * Rectangular assumption: wall 1 opposite wall 3 (length), wall 2 opposite wall 4 (width).
 */
export function combineWalls(walls) {
  const w = (walls || []).filter(Boolean);
  const n = w.length;
  const len = (i) => (w[i] && Number.isFinite(w[i].lengthIn) ? w[i].lengthIn : null);
  let lengthIn = null;
  let widthIn = null;
  let notes = [];
  if (n === 1) {
    lengthIn = len(0);
    notes.push('Only one wall measured: width is missing.');
  } else if (n === 2) {
    lengthIn = len(0);
    widthIn = len(1);
    notes.push('Two walls measured: opposite walls were not checked.');
  } else if (n === 3) {
    lengthIn = avg([len(0), len(2)]);
    widthIn = len(1);
  } else if (n >= 4) {
    lengthIn = avg([len(0), len(2)]);
    widthIn = avg([len(1), len(3)]);
  }
  const heightIn = avg(w.map((x) => x.heightIn));
  // Keep length as the longer side for a tidy plan.
  if (lengthIn && widthIn && widthIn > lengthIn) {
    const t = lengthIn; lengthIn = widthIn; widthIn = t;
  }
  // Consistency check between opposite walls.
  const mismatch = [];
  if (n >= 3 && len(0) && len(2)) {
    const d = Math.abs(len(0) - len(2)) / avg([len(0), len(2)]);
    if (d > 0.05) mismatch.push('Walls 1 and 3 differ by ' + Math.round(d * 100) + '%.');
  }
  if (n >= 4 && len(1) && len(3)) {
    const d = Math.abs(len(1) - len(3)) / avg([len(1), len(3)]);
    if (d > 0.05) mismatch.push('Walls 2 and 4 differ by ' + Math.round(d * 100) + '%.');
  }
  return {
    lengthIn, widthIn, heightIn,
    areaSqFt: rectAreaSqFt(lengthIn, widthIn),
    wallCount: n,
    notes: notes.concat(mismatch),
  };
}

/**
 * Room from AR floor corners (meters, WebXR world) tapped in order, plus optional ceiling point.
 * Returns inches.
 */
export function roomFromCorners(corners, ceiling) {
  const M = 39.37007874015748;
  const c = (corners || []).map((p) => ({ x: p.x * M, y: p.y * M, z: p.z * M }));
  const edges = [];
  if (c.length >= 2) {
    const closed = c.length >= 3;
    const count = closed ? c.length : c.length - 1;
    for (let i = 0; i < count; i++) {
      const a = c[i];
      const b = c[(i + 1) % c.length];
      edges.push(distHorizontal(a, b));
    }
  }
  let heightIn = null;
  if (ceiling && c.length >= 3) {
    const cp = { x: ceiling.x * M, y: ceiling.y * M, z: ceiling.z * M };
    heightIn = planeDistance(cp, c[0], c[1], c[2]);
  } else if (ceiling && c.length >= 1) {
    heightIn = Math.abs(ceiling.y - corners[0].y) * M;
  }
  let lengthIn = null;
  let widthIn = null;
  if (c.length === 4) {
    lengthIn = avg([edges[0], edges[2]]);
    widthIn = avg([edges[1], edges[3]]);
  } else if (c.length === 3) {
    const sorted = [...edges].sort((a, b) => b - a);
    lengthIn = sorted[0];
    widthIn = sorted[1];
  } else if (c.length === 2) {
    lengthIn = edges[0];
  }
  if (lengthIn && widthIn && widthIn > lengthIn) { const t = lengthIn; lengthIn = widthIn; widthIn = t; }
  const areaSqFt = c.length >= 3 ? polygonAreaSqFt(c) : rectAreaSqFt(lengthIn, widthIn);
  return { lengthIn, widthIn, heightIn, areaSqFt, edgesIn: edges, corners: c };
}

/** Version comparison: returns >0 if a is newer than b. */
export function compareVersions(a, b) {
  const pa = String(a || '0').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '0').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}
