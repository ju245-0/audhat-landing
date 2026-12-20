// Typed errors of the audio loader. Tell them apart with `instanceof` or `error.code`.

export class AudioError extends Error {
  /** @param {string} message @param {{code?: string, cause?: unknown}} [options] */
  constructor(message, { code = 'audio', cause } = {}) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = new.target.name;
    this.code = code;
  }
}

/** The browser cannot do what the loader needs (no fetch, no AudioContext). */
export class AudioUnavailableError extends AudioError {
  constructor(message, options) { super(message, { code: 'unavailable', ...options }); }
}

/** The manifest file is missing, is not valid JSON, or does not follow the manifest format. */
export class AudioManifestError extends AudioError {
  constructor(message, options) { super(message, { code: 'manifest', ...options }); }
}

/** A clip id is not in the manifest, or its file is not on the server. */
export class AudioClipMissingError extends AudioError {
  constructor(message, options) { super(message, { code: 'missing', ...options }); }
}

/** A clip file was found but its bytes are wrong (size or sha256 differs from the manifest) or it cannot be decoded. */
export class AudioClipCorruptError extends AudioError {
  constructor(message, options) { super(message, { code: 'corrupt', ...options }); }
}
