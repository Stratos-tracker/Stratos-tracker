/* The EFB's icons: one family of line drawings on a 24-unit grid, one stroke
 * weight, always in the colour of the text round them. An app's icon takes the
 * airline's ink on the home screen and in the list of apps.
 * SimBrief and GSX show their own logos, in one colour like the rest (see SOURCES_AND_LICENSING.md).
 */

const APP_ICONS = {
  briefing: '<path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z"/>',
  simbrief: '<g fill="currentColor" stroke="none"><path d="M2.14 4.27C6.12 4.21 9.65 3.47 13.41 1.50L22.08 14.58C17.91 16.70 13.98 18.76 9.79 20.44Z"/><path opacity=".5" d="M2.30 9.40L4.19 8.62L8.18 16.99ZM10.58 20.12C14.57 18.47 18.11 16.60 22.08 14.58L11.62 21.40Z"/><path opacity=".75" d="M1.75 11.35L3.19 10.60L8.18 16.99L9.42 19.63ZM10.09 20.34L10.58 20.12L11.62 21.40L22.08 14.58L12.07 22.50Z"/></g>',
  navigator: '<path d="m9 4-6 2.2v14L9 18l6 2.5 6-2.2V4l-6 2.5z"/><path d="M9 4v14M15 6.5v14"/>',
  charts: '<path d="M5 3h14v18H5z"/><path d="M5 7.5h14M12 11v4M8 17.5 12 15l4 2.5"/>',
  performance: '<path d="M9.5 3 5 21M14.5 3 19 21M12 4v2.6M12 9.6v3M12 15.8V20"/>',
  weightbalance: '<path d="M12 3v18M7 21h10M4 7h16"/><path d="m2.5 14.5 3-7.5 3 7.5a4.4 4.4 0 0 1-6 0ZM15.500 14.5l3-7.5 3 7.5a4.4 4.4 0 0 1-6 0Z"/>',
  fuel: '<path d="M3 21h12M4.500 21V5a2 2 0 0 1 2-2h5a2 2 0 0 1 2 2v16M4.500 10h9"/><path d="M13.500 13H15a2 2 0 0 1 2 2v2.200a1.900 1.900 0 0 0 3.800 0V9.500L17.500 6"/>',
  weather: '<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/>',
  checklists: '<path d="M11 6h10M11 12h10M11 18h10M3 6l1.500 1.500L7.500 4.500M3 12l1.500 1.500 3-3M3 18l1.500 1.500 3-3"/>',
  airport: '<path d="M18.200 12.300 20 6H4l1.800 6.300a1 1 0 0 0 1 .7h10.500a1 1 0 0 0 .9-.7ZM8 13v8M16 13v8M12 6V2.500M9.300 6l.7 7M14.700 6l-.7 7"/>',
  flightplan: '<circle cx="5.500" cy="18.500" r="2.500"/><circle cx="18.500" cy="5.500" r="2.500"/><path d="M8 18.500h8.300a3.250 3.250 0 0 0 0-6.500H7.700a3.250 3.250 0 0 1 0-6.500H16"/>',
  routes: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3.6 3.2 3.600 14.800 0 18M12 3c-3.600 3.200-3.600 14.800 0 18"/>',
  ground: '<path fill="currentColor" stroke="none" d="M26.71 18.81L24.31 18.79L21.47 12.86L18.41 16.23L6.58 16.21L6.69 15.71L7.34 13.81L7.42 13.72L14.51 13.72L14.61 13.54L14.65 13.01L14.62 12.88L14.45 12.71L9.42 12.66L8.92 12.50L8.57 12.21L8.30 11.64L8.30 10.65L9.46 6.58L17.01 6.55L18.38 6.61L17.79 5.32L17.81 5.19L20.27 5.18L20.37 5.22L20.49 5.42L22.27 8.97L22.58 8.68L22.58 8.58L22.67 8.57L24.80 6.30L26.84 6.31L27.47 6.38L27.50 6.51L27.17 6.95L23.20 11.21L26.47 18.14L26.75 18.74ZM0.99 16.21L-3.38 16.22L-3.50 16.14L-1.16 8.75L-0.83 8.01L-0.44 7.49L0.39 6.83L1.09 6.56L1.42 6.53L7.75 6.55L8.48 6.57L8.68 6.64L8.73 7.51L8.35 8.92L2.02 8.97L1.60 9.05L1.25 9.31L1.01 9.71L-0.21 13.62L3.92 13.62L4.25 13.52L4.37 13.41L4.69 12.91L4.75 12.55L2.52 12.56L2.41 12.51L3.29 10.16L7.92 10.18L7.99 10.25L6.79 14.14L6.37 14.91L5.88 15.43L5.19 15.89L4.39 16.16ZM16.68 14.80L20.31 10.71L18.91 7.66L18.64 7.10L18.58 7.08L18.54 6.89L18.82 7.75L18.44 9.01L18.38 9.07L11.28 9.10L11.11 9.55L11.11 9.95L11.21 10.10L11.35 10.16L15.91 10.20L16.51 10.33L16.93 10.58L17.18 10.85L17.38 11.24L17.46 11.61L17.46 12.08Z"/>',
  cabin: '<path d="M4 9.500v5h3.500L13 19V5L7.500 9.500zM16.500 9a4.200 4.200 0 0 1 0 6M19 6.200a8.200 8.200 0 0 1 0 11.600"/>',
  online: '<path d="M3.500 14v-2a8.500 8.500 0 0 1 17 0v2M3.500 13.500h3.200v5.500H5a1.500 1.500 0 0 1-1.500-1.500zM20.500 13.500h-3.200v5.500H19a1.500 1.500 0 0 0 1.500-1.500z"/>',
  tools: '<path d="M5 3h14v18H5zM8 6.500h8v3H8zM8.500 13.500h0M12 13.500h0M15.500 13.500h0M8.500 17.200h0M12 17.200h0M15.500 17.200h0"/>',
  notepad: '<path d="m4 20 1.200-4.600L16.600 4a1.900 1.900 0 0 1 2.700 0l.7.7a1.900 1.900 0 0 1 0 2.700L8.600 18.800zM14.500 6.200l3.300 3.300"/>',
  logbook: '<path d="M12 6.500v14M3 4.500h5.500A3.500 3.500 0 0 1 12 8a3.500 3.500 0 0 1 3.500-3.500H21V18h-6a3 3 0 0 0-3 2.500A3 3 0 0 0 9 18H3z"/>',
  settings: '<path d="M3 6h9M17 6h4M3 12h3M11 12h10M3 18h11M19 18h2"/><circle cx="14.500" cy="6" r="2.300"/><circle cx="8.500" cy="12" r="2.300"/><circle cx="16.500" cy="18" r="2.300"/>',
};

export const ICON_IDS = Object.keys(APP_ICONS);

const line = (body, size, width, cls) => `<svg class="${cls}" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;

/** An app's icon: decorative, the label beside it names the app. */
export const appIcon = (id, size = 34) => line(APP_ICONS[id] || APP_ICONS.settings, size, 1.5, 'ico');

const GLYPHS = {
  home: '<path d="M4 10.500 12 4l8 6.500V20h-5.500v-6h-5v6H4z"/>',
  import: '<path d="M12 4v11M7.5 10.5 12 15l4.5-4.500M5 19.500h14"/>',
  day: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2.500M12 18.500V21M3 12h2.500M18.5 12H21M5.6 5.600l1.8 1.800M16.6 16.600l1.8 1.800M5.6 18.400l1.8-1.800M16.6 7.400l1.8-1.8"/>',
  night: '<path d="M19.5 14.500A8 8 0 0 1 9.5 4.500a8 8 0 1 0 10 10z"/>',
  exit: '<path d="M14 4.500h5.500V10M19 5l-8 8M17 13.500V19H5V7h5.5"/>',
  back: '<path d="M14.5 5 8 12l6.5 7"/>',
  next: '<path d="M9.5 5 16 12l-6.5 7"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  refresh: '<path d="M19 12a7 7 0 1 1-2.2-5.100M19 4v4h-4"/>',
  search: '<circle cx="10.5" cy="10.5" r="6"/><path d="m15 15 5 5"/>',
  check: '<path d="m4.500 12.500 5 5 10-11"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  fit: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  globe: '<circle cx="12" cy="12" r="8.500"/><path d="M3.500 12h17M12 3.500c5 5 5 12 0 17M12 3.500c-5 5-5 12 0 17"/>',
  list: '<path d="M4 6.500h16M4 12h16M4 17.500h10"/>',
  up: '<path d="m6 14.500 6-6 6 6"/>',
  down: '<path d="m6 9.500 6 6 6-6"/>',
  pin: '<path d="M9 4h6l-1 6 3.5 3.500h-11L10 10zM12 13.500V21"/>',
  star: '<path d="m12 4 2.5 5.2 5.7.8-4.1 4 1 5.6-5.1-2.7-5.1 2.7 1-5.6-4.1-4 5.7-.8z"/>',
  board: '<circle cx="8" cy="6.500" r="3"/><path d="M2.500 20v-2.500a5.500 5.500 0 0 1 11 0V20M14.500 11.500h7M18.500 8.500l3 3-3 3"/>',
  deboard: '<circle cx="8" cy="6.500" r="3"/><path d="M2.500 20v-2.500a5.500 5.500 0 0 1 11 0V20M21.500 11.500h-7M17.500 8.500l-3 3 3 3"/>',
  meal: '<path d="M3 17h18M5 17a7 7 0 0 1 14 0M12 10V7.500M10.500 7.500h3M5 20.500h14"/>',
  snow: '<path d="M12 3v18M4.200 7.500l15.600 9M19.800 7.500l-15.600 9M9.500 4.500 12 7l2.500-2.500M9.500 19.500 12 17l2.500 2.500"/>',
  fuel: APP_ICONS.fuel,
  tug: '<path d="M5 17.500H3V12h7V6h5l2.500 6H21v5.500h-2M9 17.500h6"/><circle cx="7" cy="17.500" r="2"/><circle cx="17" cy="17.500" r="2"/>',
  map: APP_ICONS.navigator,
  plane: APP_ICONS.briefing,
  minusBold: '<path d="M6 12h12"/>',
  grow: '<path d="M13.500 4.500h6v6M10.500 19.500h-6v-6M19 5l-5.500 5.500M5 19l5.500-5.500"/>',
};
export const glyph = (name, size = 20) => line(GLYPHS[name] || '', size, 1.7, 'gl');

// A swept-wing airliner seen from above, nose up, centred on 0,0 and 40 units long.
export const PLANE = 'M0-20c1.8 0 2.7 3 2.7 6.4v7.8L20 5.2v4L2.7 4.4v8.2L8 16.4v3L0 17.4l-8 2v-3l5.3-3.8V4.4L-20 9.2v-4L-2.7-5.8v-7.8C-2.7-17-1.8-20 0-20z';

/** The top-view airliner used on route lines, pointing right. */
export const planeGlyph = (size = 22) => `<svg class="gl" viewBox="-22 -22 44 44" width="${size}" height="${size}" fill="currentColor" aria-hidden="true"><path transform="rotate(90)" d="${PLANE}"/></svg>`;
