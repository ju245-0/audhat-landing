// Python's round() for numbers: halves go to the even neighbour (round(2.5) = 2, round(3.5) = 4).
export function pyRound(x) {
  const floor = Math.floor(x);
  const diff = x - floor;
  if (diff < 0.5) return floor;
  if (diff > 0.5) return floor + 1;
  return floor % 2 === 0 ? floor : floor + 1;
}
