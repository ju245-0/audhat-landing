// Which designer settings apply to a subject. PURE and shared (the server uses it; the client may in phase B).
//   resolveSettings({ designerActive, systemActive, requested? })
//     designerActive  { ownerId, version, document } | null    the ACTIVE version of the subject's owner designer
//     systemActive    { ownerId?, version, document } | null    the ACTIVE SYSTEM version
//     requested       { ownerType: 'DESIGNER'|'SYSTEM', ownerId, version, document, isActive } | null   a version asked for explicitly (viewing the same raw records under it)
//   -> { document, settingsUsed: { ownerType: 'DESIGNER'|'SYSTEM'|'CONFIG', ownerId, version, isActive } }
// Order: the requested version, else the owner designer's active version, else the SYSTEM active version, else the built-in config (document null).
// Scores are never stored: they are computed from raw records with the returned document.
export function resolveSettings({ designerActive = null, systemActive = null, requested = null } = {}) {
  const used = (ownerType, ownerId, version, isActive) => ({ ownerType, ownerId, version, isActive });
  if (requested) return { document: requested.document, settingsUsed: used(requested.ownerType, requested.ownerId, requested.version, Boolean(requested.isActive)) };
  if (designerActive?.document) return { document: designerActive.document, settingsUsed: used('DESIGNER', designerActive.ownerId, designerActive.version, true) };
  if (systemActive?.document) return { document: systemActive.document, settingsUsed: used('SYSTEM', systemActive.ownerId ?? null, systemActive.version, true) };
  return { document: null, settingsUsed: used('CONFIG', null, null, true) };
}
