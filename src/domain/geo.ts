/** City centres are used as the default address when a user has not set one. */
export const CITIES: Record<string, { lat: number; lng: number }> = {
  Bengaluru: { lat: 12.968, lng: 77.587 },
  Mumbai: { lat: 19.059, lng: 72.878 },
  Delhi: { lat: 28.623, lng: 77.215 },
  Hyderabad: { lat: 17.389, lng: 78.48 },
  Chennai: { lat: 13.069, lng: 80.275 },
  Pune: { lat: 18.512, lng: 73.875 },
};

const CITY_ALIASES: Record<string, string> = { bangalore: "Bengaluru", bombay: "Mumbai", "new delhi": "Delhi", madras: "Chennai" };

export function parseCity(input: string): string | undefined {
  const key = input.trim().toLowerCase();
  return CITY_ALIASES[key] ?? Object.keys(CITIES).find((city) => city.toLowerCase() === key);
}

const ROAD_FACTOR = 1.3; // roads are longer than a straight line
const RIDER_KMPH = 25;

export function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

export function travelMinutes(from: { lat: number; lng: number }, to: { lat: number; lng: number }): number {
  return Math.ceil(((distanceKm(from, to) * ROAD_FACTOR) / RIDER_KMPH) * 60);
}
