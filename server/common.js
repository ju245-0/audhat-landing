// Constants and the error class shared by the services and the HTTP routes (kept free of imports so tools and the Workers build can load it alone).

// Account types (one per account, `user_roles.role`) and the MODES a request can act in. An expert holds a FIXED bundle of three modes (no per-mode granting).
export const ACCOUNT_TYPES = Object.freeze(['admin', 'expert', 'client', 'caregiver']);
export const MODES_OF = Object.freeze({ admin: Object.freeze(['admin']), expert: Object.freeze(['issuer', 'designer', 'counselor']), client: Object.freeze(['client']), caregiver: Object.freeze(['caregiver']) });
export const MODES = Object.freeze(['admin', 'issuer', 'designer', 'counselor', 'client', 'caregiver']);
export const ROLES = MODES; // kept name: the list of things a route can allow
export const PREFIX = Object.freeze({ admin: 'A', expert: 'E', client: 'C', caregiver: 'CG' });
/** Valid account code: A- / E- / C- / CG- and 4+ digits. Old formats (S-, D-, the old staff C-) are not valid here; what a code IS comes from the database. */
export const CODE_PATTERN = '^(A|E|C|CG)-[0-9]{4,}$';
export const MODE_HEADER = 'x-audhat-mode';
export const INVITE_MS = 7 * 24 * 3600 * 1000; // activation code
export const RESET_MS = 24 * 3600 * 1000; // password reset code (shorter: it opens an account that already exists)
export const SESSION_MS = 12 * 3600 * 1000;
export const LOCK_MS = 15 * 60 * 1000;
export const MAX_FAILURES = 5;
export const REGULAR_MODE = 'regular';

export class HttpError extends Error {
  constructor(status, code, message) { super(message ?? code); this.status = status; this.code = code; }
}
