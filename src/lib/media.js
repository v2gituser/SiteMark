import { createTranslator } from './i18n.js';

export function readFileAsDataURL(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || new Error('File read failed'));
    reader.readAsDataURL(file);
  });
}

export async function compressImage(file, lang = 'en') {
  const t = createTranslator(lang);
  if (!file) return null;
  if (file.size > 15 * 1024 * 1024) {
    throw new Error(t('imageTooLarge'));
  }
  try {
    const data = await readFileAsDataURL(file);
    const img = new Image();
    img.src = data;
    await img.decode();
    const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.8);
  } catch (_) {
    throw new Error(t('imageDecodeError'));
  }
}
