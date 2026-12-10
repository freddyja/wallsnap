// WallSnap local storage. Everything stays on this device.
export const HISTORY_KEY = 'wallsnap-history-v1';
export const DRAFT_KEY = 'wallsnap-draft-v1';
export const SCHEMA = 'wallsnap-room-v1';

export function loadHistory(store = localStorage) {
  try {
    const raw = store.getItem(HISTORY_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function saveRoom(room, store = localStorage) {
  const list = loadHistory(store).filter((r) => r.id !== room.id);
  list.unshift(room);
  store.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, 50)));
  return list;
}

export function deleteRoom(id, store = localStorage) {
  const list = loadHistory(store).filter((r) => r.id !== id);
  store.setItem(HISTORY_KEY, JSON.stringify(list));
  return list;
}

export function newId() {
  return 'ws-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
}

const r2 = (n) => (Number.isFinite(n) ? Math.round(n * 100) / 100 : null);

/** JSON room model (no photos, so files stay small). */
export function roomToJson(room, formatFtIn) {
  return {
    schema: SCHEMA,
    app: 'WallSnap',
    appVersion: room.appVersion || '0.1.0',
    id: room.id,
    name: room.name || 'Room',
    method: room.method,
    createdAt: room.createdAt,
    units: 'inches',
    dimensions: {
      lengthIn: r2(room.lengthIn),
      widthIn: r2(room.widthIn),
      heightIn: r2(room.heightIn),
      length: formatFtIn(room.lengthIn),
      width: formatFtIn(room.widthIn),
      height: formatFtIn(room.heightIn),
      floorAreaSqFt: r2(room.areaSqFt),
    },
    walls: (room.walls || []).map((w, i) => ({
      index: i + 1,
      label: w.label || 'Wall ' + (i + 1),
      lengthIn: r2(w.lengthIn),
      heightIn: r2(w.heightIn),
      length: formatFtIn(w.lengthIn),
      height: formatFtIn(w.heightIn),
      reference: w.reference || null,
    })),
    measurements: (room.measurements || []).map((m) => ({
      label: m.label, inches: r2(m.inches), value: formatFtIn(m.inches),
    })),
    floorPolygonIn: room.polygon ? room.polygon.map((p) => ({ x: r2(p.x), z: r2(p.z) })) : null,
    notes: room.notes || [],
    accuracy: 'Estimate only. Photo and reference-based measurements can be off by several percent, more with angled photos.',
  };
}
