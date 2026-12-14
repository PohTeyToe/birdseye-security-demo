/**
 * A simple map of the western end of Lake Ontario. Coordinates are real (degrees), drawn with an
 * equirectangular projection. The yards are mock; they sit in the real cities their contracts name.
 * The shoreline and highways are traced by hand at low detail, so treat them as a sketch.
 */

type LatLon = [lat: number, lon: number];

const BOUNDS = { west: -80.42, east: -79.12, south: 43.17, north: 43.93 };
const COS = Math.cos((((BOUNDS.north + BOUNDS.south) / 2) * Math.PI) / 180);
const SCALE = 1000;

export const MAP_W = Math.round((BOUNDS.east - BOUNDS.west) * COS * SCALE);
export const MAP_H = Math.round((BOUNDS.north - BOUNDS.south) * SCALE);

export function project([lat, lon]: LatLon): [number, number] {
  return [(lon - BOUNDS.west) * COS * SCALE, (BOUNDS.north - lat) * SCALE];
}

/** City centres for each contract's city. */
export const CITY: Record<string, LatLon> = {
  Brampton: [43.731, -79.762],
  Mississauga: [43.589, -79.644],
  Milton: [43.518, -79.877],
  Vaughan: [43.837, -79.508],
  Cambridge: [43.361, -80.314],
  Hamilton: [43.256, -79.869],
};

/** Birdseye's head office, from the posting: Mississauga, postal code L4V 1H3 (Malton, by Pearson). */
export const HQ: LatLon = [43.7, -79.63];

const LAKE: LatLon[] = [
  [43.272, -79.875], [43.3, -79.8], [43.33, -79.785], [43.38, -79.72], [43.43, -79.67], [43.48, -79.62],
  [43.55, -79.58], [43.59, -79.53], [43.625, -79.46], [43.632, -79.38], [43.665, -79.3], [43.7, -79.24],
  [43.735, -79.18], [43.77, -79.0], [43.2, -79.0], [43.18, -79.25], [43.195, -79.42], [43.205, -79.56],
  [43.23, -79.7], [43.255, -79.78],
];

export const HIGHWAYS: { name: string; path: LatLon[]; label: LatLon }[] = [
  {
    name: '401',
    path: [[43.43, -80.47], [43.4, -80.33], [43.46, -80.1], [43.51, -79.92], [43.59, -79.76], [43.65, -79.62], [43.71, -79.47], [43.76, -79.3], [43.8, -79.12]],
    label: [43.452, -80.17],
  },
  {
    name: '403',
    path: [[43.2, -80.08], [43.22, -79.97], [43.26, -79.91], [43.33, -79.83], [43.44, -79.72], [43.57, -79.67], [43.63, -79.68]],
    label: [43.385, -79.81],
  },
  { name: '400', path: [[43.97, -79.56], [43.85, -79.54], [43.76, -79.53]], label: [43.92, -79.575] },
  { name: '410', path: [[43.8, -79.74], [43.72, -79.7], [43.64, -79.68]], label: [43.77, -79.755] },
];

const d = (pts: LatLon[], close = false) =>
  pts.map((p, i) => `${i ? 'L' : 'M'}${project(p).map((v) => v.toFixed(1)).join(' ')}`).join('') + (close ? 'Z' : '');

export const lakePath = d(LAKE, true);
export const highwayPath = (path: LatLon[]) => d(path);
export const LAKE_LABEL: LatLon = [43.56, -79.16];
