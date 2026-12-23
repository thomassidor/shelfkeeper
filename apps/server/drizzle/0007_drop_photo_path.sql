-- The app hasn't used the photos' path since 0.11.1 (the file is found by the id). 0.11.1 still runs
-- on the database without it; 0.11.0 and older name it, and need a backup from before to go back to.
ALTER TABLE `photos` DROP COLUMN `path`;
