import fs from 'node:fs';
import { TRADITIONS } from '../data/traditions.js';

export const ZONES = JSON.parse(fs.readFileSync(new URL('../data/zones.json', import.meta.url)));
const shift = process.env.FAKE_NOW ? Date.parse(process.env.FAKE_NOW) - Date.now() : 0;
if (Number.isNaN(shift)) throw new Error('FAKE_NOW must be an ISO date');
export const now = () => Date.now() + shift;
export const isCountry = cc => Object.hasOwn(ZONES, cc);

// The New Year being celebrated: the coming one in December, otherwise the one we live in.
export const targetYear = (t = now()) => { const d = new Date(t); return d.getUTCFullYear() + (d.getUTCMonth() === 11 ? 1 : 0); };

const clocks = new Map();
function offsetMs(zone, t) {
  if (!clocks.has(zone)) clocks.set(zone, new Intl.DateTimeFormat('en-US', {
    timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
  }));
  const p = Object.fromEntries(clocks.get(zone).formatToParts(t).map(x => [x.type, x.value]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(t / 1000) * 1000;
}

const cache = new Map();
export function midnight(cc, year = targetYear()) {
  const key = cc + year;
  if (!cache.has(key)) {
    const wall = Date.UTC(year, 0, 1);
    const guess = wall - offsetMs(ZONES[cc][0], wall);
    cache.set(key, wall - offsetMs(ZONES[cc][0], guess));
  }
  return cache.get(key);
}
export const hasEntered = cc => now() >= midnight(cc);

// The season runs from 1 December until the last country has passed midnight. Outside it the games lead and the clocks count to the end of each country's day.
export const season = (t = now()) => t < Math.max(...Object.keys(ZONES).map(cc => midnight(cc, targetYear(t)))) && (new Date(t).getUTCMonth() === 11 || new Date(t).getUTCMonth() === 0);

// The moment the running day ends in a country. Some countries change their clocks exactly at midnight, so both offsets around it are tried.
const ends = new Map();
export function dayEnd(cc, t = now()) {
  const old = ends.get(cc); if (old && t >= old.from && t < old.at) return old.at;
  const zone = ZONES[cc][0], wall = (Math.floor((t + offsetMs(zone, t)) / 864e5) + 1) * 864e5;
  const at = [-864e5, 864e5].map(d => wall - offsetMs(zone, wall + d)).sort((a, b) => a - b).find(x => x + offsetMs(zone, x) >= wall);
  ends.set(cc, { from: t, at }); return at;
}

// In the season the clocks count to the New Year, otherwise to the end of today.
export const world = () => {
  const on = season();
  return { now: now(), year: targetYear(), season: on, countries: Object.keys(ZONES).map(cc => ({ cc, at: on ? midnight(cc) : dayEnd(cc), ...(TRADITIONS[cc] ?? {}) })) };
};
