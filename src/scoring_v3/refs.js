// A connection item points at something with a text reference:
//   'tag:HIT'      the number of valid units that carry the tag (stage tags -> values only)
//   'value:<id>'   another ② value of the same activity
//   'const:1'      a constant number (used as a "denominator of 1" for plain weighted means)
import { parseTag } from './tags.js';

export function parseRef(ref) {
  if (typeof ref !== 'string') throw new TypeError('ref must be a string');
  const at = ref.indexOf(':');
  if (at < 0) throw new TypeError(`bad ref "${ref}" (expected tag:… | value:… | const:…)`);
  const kind = ref.slice(0, at);
  const rest = ref.slice(at + 1);
  if (kind === 'tag') {
    parseTag(rest);
    return { kind, tag: rest };
  }
  if (kind === 'value') {
    if (rest === '') throw new TypeError(`bad ref "${ref}"`);
    return { kind, id: rest };
  }
  if (kind === 'const') {
    const number = Number(rest);
    if (rest === '' || !Number.isFinite(number)) throw new TypeError(`bad ref "${ref}"`);
    return { kind, number };
  }
  throw new TypeError(`bad ref "${ref}" (unknown kind "${kind}")`);
}
