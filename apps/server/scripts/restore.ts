// Puts a nightly backup back, while the app is stopped. Without a date it lists what there is.
//   docker compose run --rm shelfkeeper node scripts/restore.ts [yyyy-mm-dd]
//   npm run restore -- [yyyy-mm-dd]           (without Docker)
import { listBackups, restoreBackup } from '../src/backup.ts';
import { checkDataDir, loadConfig } from '../src/config.ts';
import { orExplain } from '../src/problem.ts';

const date = process.argv[2];
await orExplain('Nothing was restored:', async () => {
  const config = loadConfig();
  if (!date) {
    const days = await listBackups(config.backupDir);
    console.log(days.length ? `Backups in ${config.backupDir}:\n${days.map((d) => `  ${d}`).join('\n')}\nGive one of the dates to put it back.` : `There are no backups in ${config.backupDir} yet.`);
    return;
  }
  checkDataDir(config.dataDir);
  const { aside, photos } = await restoreBackup({ dataDir: config.dataDir, dir: config.backupDir }, date);
  console.log(`The backup of ${date} is back (${photos} photo files). Start Shelfkeeper again.\nWhat was there before is in ${aside}: delete that folder when everything looks right.`);
});
