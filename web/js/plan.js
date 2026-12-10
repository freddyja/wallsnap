// WallSnap blueprint-style floor plan (SVG). No DOM dependency beyond string output.
import { formatFtIn } from './math.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/**
 * room: { lengthIn, widthIn, heightIn, areaSqFt, name, polygon?: [{x,z}] }
 * Returns an SVG string, 800x600 viewBox.
 */
export function floorPlanSvg(room, opts = {}) {
  const W = 800, H = 600;
  const cyan = '#22D3EE', amber = '#F59E0B', text = '#E2E8F0', muted = '#94A3B8';
  const padL = 90, padR = 170, padT = 150, padB = 90;
  const availW = W - padL - padR, availH = H - padT - padB;

  let poly = null;
  let L = room.lengthIn, Wd = room.widthIn;
  if (room.polygon && room.polygon.length >= 3) {
    const xs = room.polygon.map((p) => p.x), zs = room.polygon.map((p) => p.z);
    const minX = Math.min(...xs), minZ = Math.min(...zs);
    poly = room.polygon.map((p) => ({ x: p.x - minX, z: p.z - minZ }));
    L = Math.max(...xs) - minX; Wd = Math.max(...zs) - minZ;
  }
  const hasRoom = L > 0 && Wd > 0;
  if (!hasRoom) { L = 144; Wd = 120; }
  const scale = Math.min(availW / L, availH / Wd);
  const rw = L * scale, rh = Wd * scale;
  const x0 = padL + (availW - rw) / 2, y0 = padT + (availH - rh) / 2;
  const x1 = x0 + rw, y1 = y0 + rh;

  const parts = [];
  parts.push('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H + '" role="img" aria-label="' + esc(planAlt(room)) + '">');
  parts.push('<defs>' +
    '<pattern id="bp-small" width="20" height="20" patternUnits="userSpaceOnUse"><path d="M20 0H0V20" fill="none" stroke="#22D3EE" stroke-opacity="0.08" stroke-width="1"/></pattern>' +
    '<pattern id="bp-big" width="100" height="100" patternUnits="userSpaceOnUse"><rect width="100" height="100" fill="url(#bp-small)"/><path d="M100 0H0V100" fill="none" stroke="#22D3EE" stroke-opacity="0.16" stroke-width="1"/></pattern>' +
    '<radialGradient id="bp-glow" cx="50%" cy="45%" r="60%"><stop offset="0%" stop-color="#22D3EE" stop-opacity="0.12"/><stop offset="100%" stop-color="#22D3EE" stop-opacity="0"/></radialGradient>' +
    '<linearGradient id="bp-bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#0B1220"/><stop offset="100%" stop-color="#111827"/></linearGradient>' +
    '<marker id="bp-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="' + amber + '"/></marker>' +
    '<filter id="bp-lineglow" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="3" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>' +
    '</defs>');
  parts.push('<rect width="' + W + '" height="' + H + '" fill="url(#bp-bg)"/>');
  parts.push('<rect width="' + W + '" height="' + H + '" fill="url(#bp-big)"/>');
  parts.push('<rect width="' + W + '" height="' + H + '" fill="url(#bp-glow)"/>');

  // Title block
  parts.push('<text x="40" y="52" fill="' + text + '" font-family="Space Grotesk, Inter, sans-serif" font-size="26" font-weight="600" letter-spacing="1">' + esc(room.name || 'Room') + '</text>');
  parts.push('<text x="40" y="76" fill="' + muted + '" font-family="Inter, sans-serif" font-size="13" letter-spacing="2">WALLSNAP · TOP-DOWN FLOOR PLAN · ESTIMATE</text>');

  // Room shape
  const wallStroke = 8;
  if (poly) {
    const pts = poly.map((p) => (x0 + p.x * scale).toFixed(1) + ',' + (y0 + p.z * scale).toFixed(1)).join(' ');
    parts.push('<polygon points="' + pts + '" fill="rgba(34,211,238,0.06)" stroke="' + cyan + '" stroke-width="' + wallStroke + '" stroke-linejoin="round" filter="url(#bp-lineglow)"/>');
  } else {
    parts.push('<rect x="' + x0.toFixed(1) + '" y="' + y0.toFixed(1) + '" width="' + rw.toFixed(1) + '" height="' + rh.toFixed(1) + '" fill="rgba(34,211,238,0.06)" stroke="' + cyan + '" stroke-width="' + wallStroke + '" stroke-linejoin="round" filter="url(#bp-lineglow)"/>');
    // door symbol on the bottom wall (decorative, left third)
    const dx = x0 + rw * 0.18, dw = Math.min(rw * 0.16, 60);
    parts.push('<line x1="' + dx.toFixed(1) + '" y1="' + y1.toFixed(1) + '" x2="' + (dx + dw).toFixed(1) + '" y2="' + y1.toFixed(1) + '" stroke="#0B1220" stroke-width="' + (wallStroke + 2) + '"/>');
    parts.push('<path d="M' + dx.toFixed(1) + ' ' + y1.toFixed(1) + ' A' + dw.toFixed(1) + ' ' + dw.toFixed(1) + ' 0 0 0 ' + (dx + dw).toFixed(1) + ' ' + (y1 - dw).toFixed(1) + '" fill="none" stroke="' + cyan + '" stroke-opacity="0.55" stroke-width="1.5" stroke-dasharray="4 4"/>');
    parts.push('<line x1="' + (dx + dw).toFixed(1) + '" y1="' + y1.toFixed(1) + '" x2="' + (dx + dw).toFixed(1) + '" y2="' + (y1 - dw).toFixed(1) + '" stroke="' + cyan + '" stroke-opacity="0.55" stroke-width="1.5"/>');
  }

  // Corner ticks
  const corners = poly ? poly.map((p) => [x0 + p.x * scale, y0 + p.z * scale]) : [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  for (const [cx, cy] of corners) {
    parts.push('<circle cx="' + cx.toFixed(1) + '" cy="' + cy.toFixed(1) + '" r="4" fill="#0B1220" stroke="' + cyan + '" stroke-width="2"/>');
  }

  // Length dimension (above, horizontal)
  const dimY = y0 - 40;
  parts.push('<line x1="' + x0.toFixed(1) + '" y1="' + y0.toFixed(1) + '" x2="' + x0.toFixed(1) + '" y2="' + (dimY - 10).toFixed(1) + '" stroke="' + amber + '" stroke-opacity="0.5" stroke-width="1"/>');
  parts.push('<line x1="' + x1.toFixed(1) + '" y1="' + y0.toFixed(1) + '" x2="' + x1.toFixed(1) + '" y2="' + (dimY - 10).toFixed(1) + '" stroke="' + amber + '" stroke-opacity="0.5" stroke-width="1"/>');
  parts.push('<line x1="' + x0.toFixed(1) + '" y1="' + dimY.toFixed(1) + '" x2="' + x1.toFixed(1) + '" y2="' + dimY.toFixed(1) + '" stroke="' + amber + '" stroke-width="1.5" marker-start="url(#bp-arrow)" marker-end="url(#bp-arrow)"/>');
  const lenLabel = room.lengthIn > 0 ? formatFtIn(room.lengthIn) : 'Length ?';
  parts.push(labelPill((x0 + x1) / 2, dimY, lenLabel, amber));

  // Width dimension (right, vertical)
  const dimX = x1 + 44;
  parts.push('<line x1="' + x1.toFixed(1) + '" y1="' + y0.toFixed(1) + '" x2="' + (dimX + 10).toFixed(1) + '" y2="' + y0.toFixed(1) + '" stroke="' + amber + '" stroke-opacity="0.5" stroke-width="1"/>');
  parts.push('<line x1="' + x1.toFixed(1) + '" y1="' + y1.toFixed(1) + '" x2="' + (dimX + 10).toFixed(1) + '" y2="' + y1.toFixed(1) + '" stroke="' + amber + '" stroke-opacity="0.5" stroke-width="1"/>');
  parts.push('<line x1="' + dimX.toFixed(1) + '" y1="' + y0.toFixed(1) + '" x2="' + dimX.toFixed(1) + '" y2="' + y1.toFixed(1) + '" stroke="' + amber + '" stroke-width="1.5" marker-start="url(#bp-arrow)" marker-end="url(#bp-arrow)"/>');
  const widLabel = room.widthIn > 0 ? formatFtIn(room.widthIn) : 'Width ?';
  parts.push(labelPill(dimX + 46, (y0 + y1) / 2, widLabel, amber, true));

  // Center info: area + ceiling
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const area = room.areaSqFt > 0 ? Math.round(room.areaSqFt) + ' sq ft' : 'Area ?';
  parts.push('<text x="' + cx.toFixed(1) + '" y="' + (cy - 6).toFixed(1) + '" text-anchor="middle" fill="' + text + '" font-family="Space Grotesk, Inter, sans-serif" font-size="30" font-weight="600">' + esc(area) + '</text>');
  const h = room.heightIn > 0 ? 'Ceiling ' + formatFtIn(room.heightIn) : 'Ceiling not measured';
  parts.push('<text x="' + cx.toFixed(1) + '" y="' + (cy + 22).toFixed(1) + '" text-anchor="middle" fill="' + muted + '" font-family="Inter, sans-serif" font-size="15">' + esc(h) + '</text>');

  // Footer note
  const note = opts.note || 'Estimated from photos. Not a survey measurement.';
  parts.push('<text x="40" y="' + (H - 32) + '" fill="' + muted + '" font-family="Inter, sans-serif" font-size="13">' + esc(note) + '</text>');
  parts.push('<text x="' + (W - 40) + '" y="' + (H - 32) + '" text-anchor="end" fill="' + muted + '" font-family="Inter, sans-serif" font-size="13">WallSnap v' + esc(opts.version || '0.1.0') + '</text>');
  parts.push('</svg>');
  return parts.join('\n');
}

function labelPill(cx, cy, label, color, vertical) {
  const w = Math.max(70, label.length * 10 + 20), h = 28;
  return '<g transform="translate(' + cx.toFixed(1) + ' ' + cy.toFixed(1) + ')">' +
    '<rect x="' + (-w / 2).toFixed(1) + '" y="' + (-h / 2) + '" width="' + w.toFixed(1) + '" height="' + h + '" rx="8" fill="#0B1220" stroke="' + color + '" stroke-opacity="0.6"/>' +
    '<text x="0" y="6" text-anchor="middle" fill="' + color + '" font-family="Space Grotesk, Inter, sans-serif" font-size="18" font-weight="600">' + esc(label) + '</text></g>';
}

function planAlt(room) {
  return 'Floor plan: length ' + formatFtIn(room.lengthIn) + ', width ' + formatFtIn(room.widthIn) +
    (room.heightIn > 0 ? ', ceiling ' + formatFtIn(room.heightIn) : '');
}
