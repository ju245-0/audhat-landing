// Typed storage errors. Callers can tell them apart with `instanceof` or with `error.code`.
// Invalid arguments (a record that breaks the envelope, a bad query) stay plain TypeError: they are caller bugs, not storage failures.

export class StorageError extends Error {
  /** @param {string} message @param {{code?: string, cause?: unknown}} [options] */
  constructor(message, { code = 'storage', cause } = {}) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = new.target.name;
    this.code = code;
  }
}

/** IndexedDB does not exist or cannot be opened (unsupported browser, private mode, blocked by settings). */
export class StorageUnavailableError extends StorageError {
  constructor(message, options) { super(message, { code: 'unavailable', ...options }); }
}

/** A database upgrade is waiting because another tab still holds an older connection open. */
export class StorageBlockedError extends StorageError {
  constructor(message, options) { super(message, { code: 'blocked', ...options }); }
}

/** The browser refused to store more data. */
export class StorageQuotaError extends StorageError {
  constructor(message, options) { super(message, { code: 'quota', ...options }); }
}

/** The stored database is newer than this code knows, or a migration step is missing / failed. */
export class StorageVersionError extends StorageError {
  constructor(message, options) { super(message, { code: 'version', ...options }); }
}

/** An export file is not an audhat export, is not valid JSON, or comes from a newer format version. */
export class StorageFormatError extends StorageError {
  constructor(message, options) { super(message, { code: 'format', ...options }); }
}

/**
 * Turn whatever IndexedDB threw into one of the typed errors above (already typed errors pass through).
 * @param {unknown} error
 * @param {string} [action] short description used in the message, e.g. 'open the database'
 */
export function mapError(error, action = 'use storage') {
  if (error instanceof StorageError) return error;
  const name = error && typeof error === 'object' ? error.name : undefined;
  const cause = error;
  if (name === 'QuotaExceededError') {
    return new StorageQuotaError(`The browser has no more room to store data (could not ${action}). Free up space or export and delete old records.`, { cause });
  }
  if (name === 'VersionError') {
    return new StorageVersionError(`The stored database is newer than this version of the app (could not ${action}).`, { cause });
  }
  if (name === 'InvalidStateError' || name === 'SecurityError' || name === 'NotSupportedError' || name === 'UnknownError') {
    return new StorageUnavailableError(`IndexedDB is not available (could not ${action}). It may be turned off, or the browser may be in private mode.`, { cause });
  }
  const detail = error && typeof error === 'object' && error.message ? `: ${error.message}` : '';
  return new StorageError(`Storage failed (could not ${action})${detail}`, { cause });
}
