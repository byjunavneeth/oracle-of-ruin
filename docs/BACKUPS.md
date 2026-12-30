# Backups

The table backs itself up. You need to do one thing: give it a second place, because the first is on the same drive as the app.

## What happens by itself

- **When**: at every start, and every hour while the table runs, if anything changed. The last hour of a session is saved at the next start.
- **What**: the whole `data` folder: campaigns, characters, your compendium entries, notes, battles, maps, pictures and sounds.
- **Where**: a folder next to the app's folder, with the same name and `backups` after it. If the app is in `C:\Games\oracle-of-ruin`, the backups are in `C:\Games\oracle-of-ruin backups`.
- **How many**: the newest 10, one for each of the latest 14 days played, and one for each of the latest 12 months. Older ones are deleted. Pictures and sounds are stored once and shared, so backups stay small.

Each backup is an ordinary folder named after its date and time. One with unreadable data is marked *(damaged)* and never replaces a good one.

## Set up a second place (recommended)

This protects you if the drive fails or the computer is lost.

1. Choose a folder on a USB drive, or in a folder that syncs to the cloud (Google Drive, OneDrive, Dropbox). Its parent folder must exist.
2. Next to `start.bat`, make a text file called **`BACKUPFOLDER.txt`**.
3. Write the folder's path on the first line and save. For example:

   ```
   E:\Oracle backups
   ```

   or

   ```
   G:\My Drive\Oracle of Ruin backups
   ```

4. Restart the table. Its window says `[backup] Saved …` for each place.

If the drive is not plugged in, the table still starts and says so in its window. The backup next to the app is made as usual.

A cloud folder keeps your group's data with that cloud company, under its terms.

## Put a backup back

1. Close the table.
2. Double-click **`restore-backup.bat`** (or run `node server/restore.js`).
3. Pick a number from the list and type `yes`.

What you had is kept in a folder called `data-before-restore-…`. Delete it yourself once you are sure.

## What is not included

- The app itself: download it again.
- `reference`, the rules database: run the SRD import again. Your own compendium entries are in the backup and return by themselves.
- `DMPASSWORD.txt` and `BACKUPFOLDER.txt`: write them again.

## Check it once

After your first session, open the backups folder and look for a folder with today's date. If you set a second place, look there too.

Deleting a campaign also saves a full copy first, in `data/backups`.
