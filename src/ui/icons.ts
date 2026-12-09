/**
 * Small inline SVG icon set (24 × 24, stroked with currentColor), so icons inherit text colour
 * and need no network requests or dependencies.
 */

function virusBody(): string {
  let spikes = '';
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    const x1 = 12 + Math.cos(a) * 5.5;
    const y1 = 12 + Math.sin(a) * 5.5;
    const x2 = 12 + Math.cos(a) * 8.5;
    const y2 = 12 + Math.sin(a) * 8.5;
    spikes += `M${x1.toFixed(2)} ${y1.toFixed(2)}L${x2.toFixed(2)} ${y2.toFixed(2)}`;
  }
  let tips = '';
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    tips += `<circle cx="${(12 + Math.cos(a) * 9.6).toFixed(2)}" cy="${(12 + Math.sin(a) * 9.6).toFixed(2)}" r="1.1" fill="currentColor" stroke="none"/>`;
  }
  return `<circle cx="12" cy="12" r="5.5"/><path d="${spikes}"/>${tips}<circle cx="10.5" cy="11" r="1" fill="currentColor" stroke="none"/><circle cx="13.5" cy="13.5" r=".8" fill="currentColor" stroke="none"/>`;
}

const PLANE =
  '<path d="M21 15.5v-1.8l-7.6-4.8V4.1a1.4 1.4 0 0 0-2.8 0v4.8L3 13.7v1.8l7.6-2.4v5.1l-2 1.5V21l3.4-1 3.4 1v-1.3l-2-1.5v-5.1z" fill="currentColor" stroke="none"/>';

const PATHS = {
  virus: virusBody(),
  target:
    '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2" fill="currentColor" stroke="none"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2.2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  unlock: '<rect x="5" y="11" width="14" height="10" rx="2.2"/><path d="M8 11V8a4 4 0 0 1 7.7-1.5"/>',
  plane: PLANE,
  planeOff: `${PLANE}<path d="M3.5 3.5l17 17" stroke-width="2.4" stroke="var(--icon-cut, #0b0f17)"/><path d="M3.5 3.5l17 17"/>`,
  skull:
    '<path d="M12 3a7.5 7.5 0 0 0-7.5 7.5c0 2.6 1.2 4.3 3 5.4V19a1 1 0 0 0 1 1h7a1 1 0 0 0 1-1v-3.1c1.8-1.1 3-2.8 3-5.4A7.5 7.5 0 0 0 12 3z"/><circle cx="9.2" cy="11" r="1.6" fill="currentColor" stroke="none"/><circle cx="14.8" cy="11" r="1.6" fill="currentColor" stroke="none"/><path d="M10.5 20v-2.2M13.5 20v-2.2"/>',
  shield: '<path d="M12 3l7.5 3v5.2c0 4.6-3.1 8-7.5 9.8-4.4-1.8-7.5-5.2-7.5-9.8V6z"/><path d="M8.8 12.2l2.2 2.2 4.3-4.4"/>',
  heart: '<path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7a4.3 4.3 0 0 1 7.5 2.8C19.5 15.4 12 20 12 20z"/>',
  bed: '<path d="M3 19V6M3 15h18v4M21 15v-2.5A3.5 3.5 0 0 0 17.5 9H11v6"/><circle cx="7" cy="11.5" r="2"/>',
  coins:
    '<ellipse cx="10" cy="7" rx="6" ry="2.6"/><path d="M4 7v4c0 1.4 2.7 2.6 6 2.6s6-1.2 6-2.6V7"/><path d="M8 13.4V17c0 1.4 2.7 2.6 6 2.6s6-1.2 6-2.6v-4c0-1.2-1.8-2.2-4.4-2.5"/>',
  users:
    '<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.4 2.7-5.6 6-5.6s6 2.2 6 5.6"/><circle cx="17" cy="9" r="2.5"/><path d="M16.5 14.4c2.6.2 4.5 2 4.5 4.8"/>',
  play: '<path d="M7 4.5v15l12.5-7.5z" fill="currentColor" stroke-linejoin="round"/>',
  pause: '<rect x="6" y="4.5" width="4" height="15" rx="1.2" fill="currentColor"/><rect x="14" y="4.5" width="4" height="15" rx="1.2" fill="currentColor"/>',
  sliders:
    '<path d="M4 6h9M18 6h2M4 12h3M12 12h8M4 18h11M20 18h0"/><circle cx="15.5" cy="6" r="2.3"/><circle cx="9.5" cy="12" r="2.3"/><circle cx="17.5" cy="18" r="2.3"/>',
  chart: '<path d="M4 4v16h16"/><path d="M8 15l3.5-4.5 3 3L20 7"/>',
  mask:
    '<path d="M5 8.5c2.4-.9 4.6-1.6 7-1.6s4.6.7 7 1.6v3.6c0 3.9-3.4 6.1-7 6.1s-7-2.2-7-6.1z"/><path d="M5 9.5H3v1.8c0 1.2.8 2.2 2.2 2.5M19 9.5h2v1.8c0 1.2-.8 2.2-2.2 2.5M8.5 11h7M8.5 14h7"/>',
  testTube: '<path d="M8.5 3h7M10 3v14a2 2 0 0 0 4 0V3M10 11h4"/><path d="M17.5 14.5l2 2M19.5 14.5l-2 2" />',
  hospital: '<rect x="3.5" y="3.5" width="17" height="17" rx="3.5"/><path d="M12 8v8M8 12h8"/>',
  flask: '<path d="M9 3h6M10 3v6.2L4.8 18.1A2 2 0 0 0 6.5 21h11a2 2 0 0 0 1.7-2.9L14 9.2V3"/><path d="M7.2 15h9.6"/>',
  syringe:
    '<path d="M14.5 5.5l4 4-9.2 9.2H5.3v-4z"/><path d="M17 3l4 4M19 5l-2.5 2.5M5.3 18.7L3 21M9.5 9.5l1.6 1.6M12 7l1.6 1.6"/>',
  restart: '<path d="M4 12a8 8 0 1 0 2.6-5.9"/><path d="M4 4v5h5"/>',
  globe:
    '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.3 2.4 3.4 5.2 3.4 8.5s-1.1 6.1-3.4 8.5c-2.3-2.4-3.4-5.2-3.4-8.5s1.1-6.1 3.4-8.5z"/>',
  layers: '<path d="M12 3.5l8.5 4.7-8.5 4.7-8.5-4.7z"/><path d="M3.5 12.5l8.5 4.7 8.5-4.7"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1" fill="currentColor"/><circle cx="4.5" cy="12" r="1" fill="currentColor"/><circle cx="4.5" cy="18" r="1" fill="currentColor"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  chevronLeft: '<path d="M15 5l-7 7 7 7"/>',
  chevronRight: '<path d="M9 5l7 7-7 7"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  help: '<circle cx="12" cy="12" r="8.5"/><path d="M9.6 9.5a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.5v.7"/><circle cx="12" cy="16.8" r=".9" fill="currentColor" stroke="none"/>',
  bolt: '<path d="M13 3L5 13.5h6L10 21l8-10.5h-6z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
  snow: '<path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9M9.5 4.5L12 7l2.5-2.5M9.5 19.5L12 17l2.5 2.5"/>',
} as const;

export type IconName = keyof typeof PATHS;

export function icon(name: IconName, size = 18, extraClass = ''): string {
  return `<svg class="icon ${extraClass}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[name]}</svg>`;
}
