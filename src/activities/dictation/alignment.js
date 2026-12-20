// Port of legacy_python/activities/dictation/alignment.py (rules unchanged): word alignment with adjacent transposition (Damerau-Levenshtein, OSA)
// and a second pass that re-reads a surface-identical omission + insertion pair as one non-adjacent transposition.
// op = { opType: 'equal'|'omission'|'insertion'|'substitution'|'transposition', origIndex, respIndex, pairedOrigIndex, transpositionKind }

function damerauOps(original, response) {
  const n = original.length;
  const m = response.length;
  const d = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = 0; i <= n; i += 1) d[i][0] = i;
  for (let j = 0; j <= m; j += 1) d[0][j] = j;
  for (let i = 1; i <= n; i += 1) {
    for (let j = 1; j <= m; j += 1) {
      const cost = original[i - 1] === response[j - 1] ? 0 : 1;
      let best = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && original[i - 1] === response[j - 2] && original[i - 2] === response[j - 1]) best = Math.min(best, d[i - 2][j - 2] + 1);
      d[i][j] = best;
    }
  }
  const ops = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    if (i > 1 && j > 1 && original[i - 1] === response[j - 2] && original[i - 2] === response[j - 1] && d[i][j] === d[i - 2][j - 2] + 1) {
      ops.push(['transposition_adjacent', i - 2, i - 1, j - 2, j - 1]);
      i -= 2; j -= 2;
    } else if (i > 0 && j > 0 && original[i - 1] === response[j - 1] && d[i][j] === d[i - 1][j - 1]) {
      ops.push(['equal', i - 1, j - 1]);
      i -= 1; j -= 1;
    } else if (i > 0 && d[i][j] === d[i - 1][j] + 1) {
      ops.push(['omission', i - 1, null]);
      i -= 1;
    } else if (j > 0 && d[i][j] === d[i][j - 1] + 1) {
      ops.push(['insertion', null, j - 1]);
      j -= 1;
    } else {
      ops.push(['substitution', i - 1, j - 1]);
      i -= 1; j -= 1;
    }
  }
  return ops.reverse();
}

const mk = (opType, origIndex = null, respIndex = null, pairedOrigIndex = null, transpositionKind = null) => ({ opType, origIndex, respIndex, pairedOrigIndex, transpositionKind });

export function alignWords(originalWords, responseWords) {
  const ops = [];
  for (const op of damerauOps(originalWords, responseWords)) {
    if (op[0] === 'transposition_adjacent') {
      const [, oi1, oi2, ri1, ri2] = op;
      ops.push(mk('transposition', oi1, ri1, oi2, 'adjacent'));
      ops.push(mk('transposition', oi2, ri2, oi1, 'adjacent'));
    } else if (op[0] === 'equal' || op[0] === 'substitution') ops.push(mk(op[0], op[1], op[2]));
    else if (op[0] === 'omission') ops.push(mk('omission', op[1], null));
    else ops.push(mk('insertion', null, op[2]));
  }
  promoteNonAdjacent(ops, originalWords, responseWords);
  return ops;
}

function promoteNonAdjacent(ops, originalWords, responseWords) {
  const omissions = ops.filter((o) => o.opType === 'omission');
  const insertions = ops.filter((o) => o.opType === 'insertion');
  const used = new Set();
  for (const om of omissions) {
    const word = originalWords[om.origIndex];
    const match = insertions.find((ins) => !used.has(ins) && responseWords[ins.respIndex] === word);
    if (!match) continue;
    used.add(match);
    const vacated = om.origIndex;
    om.opType = 'transposition';
    om.respIndex = match.respIndex;
    om.transpositionKind = 'non_adjacent';
    om.pairedOrigIndex = findAnchor(ops, vacated, om);
    ops.splice(ops.indexOf(match), 1);
  }
}

function findAnchor(ops, targetRespIndex, exclude) {
  const candidates = ops.filter((o) => o !== exclude && o.origIndex !== null && o.respIndex !== null);
  if (candidates.length === 0) return null;
  let closest = candidates[0];
  for (const c of candidates) if (Math.abs(c.respIndex - targetRespIndex) < Math.abs(closest.respIndex - targetRespIndex)) closest = c; // first minimum, like Python min()
  return closest.origIndex;
}
