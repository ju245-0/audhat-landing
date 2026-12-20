// The single entry point for saving and reading records. Import from here, never from a backend file.
// App code should call createStorage() and use only saveRecord / getRecords / listRecords; it must not know which backend runs.
export {
  DEFAULT_RECORD_SCHEMA_VERSION, DERIVED_SCORE_KEYS, MAX_USER_ID_LENGTH, RECORD_MODES, STORAGE_METHODS,
  assertJsonSafe, assertRawOnly, assertStorage, normalizeRecord, validateId, validateRecord,
} from './interface.js';
export { createMemoryStorage } from './memoryStorage.js';
export { createIndexedDbStorage } from './indexedDbStorage.js';
export { BACKENDS, createStorage, defaultBackend } from './factory.js';
export {
  EXPORT_FORMAT, EXPORT_SCHEMA_VERSION, IMPORT_MODES, exportRecords, exportToJson, importRecords, parseExport,
} from './exportImport.js';
export {
  DESIGNER_DB_NAME, createDesignerStorage, createIndexedDbDesignerStore, createMemoryDesignerStore, normalizeDesignerDocument,
} from './designerStore.js';
export { downloadJson, exportFilename, readTextFile } from './browserFiles.js';
export {
  StorageBlockedError, StorageError, StorageFormatError, StorageQuotaError, StorageUnavailableError, StorageVersionError, mapError,
} from './errors.js';
export { ApiNetworkError, createApiClient, messageOf } from './serverApi.js';
export { STATUS as UPLOAD_STATUS, createLocalKv, createUploadQueue } from './uploadQueue.js';
export { createSyncedStorage } from './syncedStorage.js';
export { createSettingsLoader } from './settingsLoader.js';
export { createPlanLoader } from './planLoader.js';
export { createServerPlanStore } from './serverPlanStore.js';
export { createServerDesignerStore } from './serverDesignerStore.js';
export { createSwitchableStorage } from './switchableStorage.js';
