-- Batches approved after a failed reading kept capture_status 'failed' and were left out of the
-- product page and the notifications. Approving now clears it; this clears those already approved.
UPDATE `items` SET `capture_status` = NULL WHERE `capture_status` = 'failed' AND `needs_review` = 0;
