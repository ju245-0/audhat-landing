// Settings overrides: new config files laid over the legacy settings objects (the legacy files themselves are never edited).
//   src/config/paceOverrides.json        cheongbaek interval, shape cue / gap pauses (about 40 % shorter)
//   src/config/songWindowOverrides.json  song word HIT / LAT windows (about 2x longer)
import pace from '../config/paceOverrides.json';
import songWindows from '../config/songWindowOverrides.json';

const strip = ({ _comment, ...rest }) => rest; // eslint-disable-line no-unused-vars

/** Deep-ish merge: objects are merged key by key, everything else is replaced. */
export function mergeSettings(base, over) {
  const out = { ...base };
  for (const [k, v] of Object.entries(strip(over))) {
    out[k] = v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object' ? mergeSettings(base[k], v) : v;
  }
  return out;
}

export const withPace = (activityId, settings) => (pace[activityId] ? mergeSettings(settings, pace[activityId]) : settings);
export const withSongWindows = (settings) => mergeSettings(settings, songWindows);
