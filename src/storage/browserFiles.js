// Thin browser helpers for export / import files. They only move text between the user's disk and the app:
// nothing is sent anywhere (no network). Everything the browser needs is passed in, so tests can use small stubs.

/** 'audhat-records-2026-11-18.json' */
export const exportFilename = (now = new Date()) => `audhat-records-${now.toISOString().slice(0, 10)}.json`;

/**
 * Let the user save JSON text as a file (a Blob download). Returns the file name used.
 * @param {string} text  JSON text, e.g. exportToJson(document)
 * @param {string} [filename]
 * @param {{document?: Document, URL?: typeof URL, Blob?: typeof Blob, setTimeout?: Function}} [env]  replaced by stubs in tests
 */
export function downloadJson(text, filename = exportFilename(), env = {}) {
  const doc = env.document ?? globalThis.document;
  const urlApi = env.URL ?? globalThis.URL;
  const BlobClass = env.Blob ?? globalThis.Blob;
  const later = env.setTimeout ?? ((fn, ms) => globalThis.setTimeout(fn, ms)); // wrapped, never stored bare
  if (!doc || !urlApi || !BlobClass) throw new Error('Downloading a file needs a browser.');
  const blob = new BlobClass([text], { type: env.type ?? 'application/json' });
  const url = urlApi.createObjectURL(blob);
  const link = doc.createElement('a');
  link.href = url;
  link.download = filename;
  doc.body.appendChild(link);
  link.click();
  link.remove();
  later(() => urlApi.revokeObjectURL(url), 0); // free the temporary address
  return filename;
}

/** Read a File chosen by the user (<input type="file">) as text. Pass the text to importRecords. */
export async function readTextFile(file) {
  if (!file || typeof file.text !== 'function') throw new TypeError('A File is needed.');
  return file.text();
}
