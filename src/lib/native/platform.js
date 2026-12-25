import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

const CHUNK_SIZE = 0x8000;

export function isNativePlatform() {
  return Capacitor.isNativePlatform();
}

export function isNativeAndroid() {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export function bytesToBase64(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK_SIZE) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK_SIZE));
  }
  return btoa(binary);
}

export function textToBase64(text) {
  return bytesToBase64(new TextEncoder().encode(text));
}

function isUserCancelled(err) {
  const msg = String(err?.message || err || '').toLowerCase();
  return err?.name === 'AbortError' || msg.includes('cancel');
}

function sanitizeFilename(filename) {
  const cleaned = String(filename || 'sitemark-export').replace(/[\\/:*?"<>|]+/g, '-').trim();
  return cleaned || 'sitemark-export';
}

/**
 * Write a binary/text file into the app cache directory and open the OS share sheet.
 * Caller should check `isNativePlatform()` before calling.
 */
export async function shareNativeFile({ filename, bytes, text, title }) {
  const safeName = sanitizeFilename(filename);
  const data = bytes != null ? bytesToBase64(bytes) : textToBase64(text ?? '');
  const written = await Filesystem.writeFile({
    path: safeName,
    data,
    directory: Directory.Cache,
    recursive: true,
  });

  try {
    await Share.share({
      title: title || safeName,
      url: written.uri,
      dialogTitle: title || safeName,
    });
    return { method: 'native-file', uri: written.uri };
  } catch (err) {
    if (isUserCancelled(err)) return { method: 'cancelled' };
    throw err;
  }
}

/**
 * Share plain text via the OS share sheet.
 */
export async function shareNativeText({ title, text }) {
  try {
    await Share.share({
      title: title || 'SiteMark',
      text: text || '',
      dialogTitle: title || 'SiteMark',
    });
    return { method: 'native' };
  } catch (err) {
    if (isUserCancelled(err)) return { method: 'cancelled' };
    throw err;
  }
}

/**
 * Save a file to Documents/SiteMark/<filename> on native platforms.
 * Falls back to the OS share sheet if scoped storage blocks direct writing.
 */
export async function saveNativeFile({ filename, bytes, text, title }) {
  const safeName = sanitizeFilename(filename);
  const data = bytes != null ? bytesToBase64(bytes) : textToBase64(text ?? '');
  try {
    const written = await Filesystem.writeFile({
      path: `SiteMark/${safeName}`,
      data,
      directory: Directory.Documents,
      recursive: true,
    });
    return { method: 'native-saved', uri: written.uri, path: `Documents/SiteMark/${safeName}` };
  } catch {
    return shareNativeFile({ filename: safeName, bytes, text, title });
  }
}
