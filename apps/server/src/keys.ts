// Keys the server made itself or was given in the app, in keys.json in the data folder (mode 0600):
// the pair that signs web push, and the key that reads the photos. A key in the environment always
// wins over the one here. They never leave the server: the API says only whether there is one.
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SetupProblem } from './problem.ts';

export const KEYS_FILE = 'keys.json';

export interface Keys {
  push?: { publicKey: string; privateKey: string };
  reading?: { with: 'api' | 'claude-code'; key: string };
}

export class KeyStore {
  private readonly file: string;
  private keys: Keys;

  constructor(dataDir: string) {
    this.file = join(dataDir, KEYS_FILE);
    try {
      this.keys = existsSync(this.file) ? (JSON.parse(readFileSync(this.file, 'utf8')) as Keys) : {};
    } catch (e) {
      throw new SetupProblem(`${this.file} can't be read (${(e as Error).message}). Put it back from a backup, or delete it: then the photo reading key has to be entered again, and every phone has to turn notifications on again.`);
    }
  }

  get(): Readonly<Keys> {
    return this.keys;
  }

  /** Changes some of them; undefined removes one. Written beside the file first, so it is never half a file. */
  set(patch: Keys): void {
    const keys = { ...this.keys, ...patch };
    writeFileSync(`${this.file}.new`, `${JSON.stringify(keys, null, 1)}\n`, { mode: 0o600 });
    renameSync(`${this.file}.new`, this.file);
    this.keys = keys;
  }
}
