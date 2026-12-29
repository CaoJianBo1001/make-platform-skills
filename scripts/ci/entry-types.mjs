import { extname } from 'node:path';

// Discovery and the Node preload must agree even when a matrix supplies a loader.
export const isNodeEntry = (file) => /\.(?:[cm]?[jt]s|[jt]sx)$/.test(file);

export function isTestEntry(name) {
  const extension = extname(name);
  if (extension !== '.py' && !isNodeEntry(name)) return false;
  return /^(?:test(?:[-_].+)?|.+[._-](?:test|spec))$/.test(name.slice(0, -extension.length));
}
