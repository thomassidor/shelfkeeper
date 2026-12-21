// Photos of the batches, on disk in <data>/photos: at most 1600 px on the long side, JPEG quality
// 80, turned upright from the EXIF orientation, plus a small copy for the cards.
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { readFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import sharp, { type Sharp } from 'sharp';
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
  let image: Sharp;
  try {
    image = sharp(input, { failOn: 'error' }).rotate();
    await image.clone().metadata();
  } catch {
    throw new ApiFailure(400, 'bad_image', 'Billedet kunne ikke læses');
  }
  await image.clone().resize({ width: MAX_SIDE, height: MAX_SIDE, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80, mozjpeg: true }).toFile(photoFile(dataDir, id));
  await image.clone().resize({ width: THUMB_SIDE, height: THUMB_SIDE, fit: 'cover' }).jpeg({ quality: 75 }).toFile(photoFile(dataDir, id, true));
  return { id, path: `photos/${id}.jpg` };
}

export const readPhoto = (dataDir: string, id: string, thumb = false) => readFile(photoFile(dataDir, id, thumb));

export async function removePhoto(dataDir: string, id: string): Promise<void> {
  await Promise.all([unlink(photoFile(dataDir, id)).catch(() => {}), unlink(photoFile(dataDir, id, true)).catch(() => {})]);
}
