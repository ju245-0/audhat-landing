// Merge the records on this device with the server's own records of the same participant by record id; on a conflict the SERVER copy wins. PURE.
export function mergeById(local = [], server = []) {
  const byId = new Map();
  for (const r of local) if (r?.id) byId.set(r.id, r);
  for (const r of server) if (r?.id) byId.set(r.id, r);
  return [...byId.values()];
}
