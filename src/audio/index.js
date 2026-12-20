// Public entry of the audio module: loading only (playback timing belongs to the activities).
export {
  AudioClipCorruptError, AudioClipMissingError, AudioError, AudioManifestError, AudioUnavailableError,
} from './errors.js';
export {
  DEFAULT_AUDIO_ROOT, MANIFEST_FILE, SUPPORTED_MANIFEST_VERSION, createAudioLoader, loadClip, loadManifest, sha256Hex,
} from './loader.js';
