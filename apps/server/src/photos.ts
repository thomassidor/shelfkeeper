// Photos of the batches, on disk in <data>/photos: at most 1600 px on the long side, JPEG quality
// 80, turned upright from the EXIF orientation, plus a small copy for the cards.
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { ApiFailure } from './errors.ts';

export const MAX_SIDE = 1600;
export const THUMB_SIDE = 320;

export interface StoredPhoto {
  id: string;
  /** Relative to the data folder. */
  path: string;
}

const dir = (dataDir: string) => join(dataDir, 'photos');
export const photoFile = (dataDir: string, id: string, thumb = false) => join(dir(dataDir), `${id}${thumb ? '.thumb' : ''}.jpg`);

export async function storePhoto(dataDir: string, input: Buffer): Promise<StoredPhoto> {
  mkdirSync(dir(dataDir), { recursive: true });
  const id = randomUUID();
  // Both made in memory first: a photo that can't be read is the photo's fault (400, the phone gives
  // up on it), a disk that can't be written is ours (500, the phone tries again later).
  let full: Buffer;
  let thumb: Buffer;
  try {
    const image = sharp(input, { failOn: 'error' }).rotate();
    full = await image.clone().resize({ width: MAX_SIDE, height: MAX_SIDE, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80, mozjpeg: true }).toBuffer();
    thumb = await image.clone().resize({ width: THUMB_SIDE, height: THUMB_SIDE, fit: 'cover' }).jpeg({ quality: 75 }).toBuffer();
  } catch {
    throw new ApiFailure(400, 'bad_image', 'Billedet kunne ikke læses');
  }
  try {
    await writeFile(photoFile(dataDir, id), full);
    await writeFile(photoFile(dataDir, id, true), thumb);
  } catch (e) {
    await removePhoto(dataDir, id);
    throw e;
  }
  return { id, path: `photos/${id}.jpg` };
}

export const readPhoto = (dataDir: string, id: string, thumb = false) => readFile(photoFile(dataDir, id, thumb));

export async function removePhoto(dataDir: string, id: string): Promise<void> {
  await Promise.all([unlink(photoFile(dataDir, id)).catch(() => {}), unlink(photoFile(dataDir, id, true)).catch(() => {})]);
}
