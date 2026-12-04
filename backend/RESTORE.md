# Backup restore procedure

`backup.sh` creates a compressed archive containing `database/` and `worlds/`. Restore is deliberately a separate, explicit operation and must first be rehearsed on a disposable host.

## Restore to a new directory

Run from the backend directory on a trusted Linux host with GNU tar:

```bash
bash ./restore.sh /secure/backup-location/titancrafthost-YYYYMMDDTHHMMSS.tar.gz /srv/titan-restore-rehearsal
```

The destination **must not already exist**. The script validates the archive layout, rejects absolute/parent-traversal paths and links/special files, extracts into a private temporary directory, verifies both `database/` and `worlds/` exist, then publishes the result as a new directory. It never merges into or overwrites an existing world.

## Verification checklist

1. Copy the archive to a separate trusted storage location before testing.
2. Restore to a new disposable path, never the live `DATA_DIR` or a live Docker volume.
3. Compare expected database files and representative world files with the source; record archive checksum and restore result.
4. Only an authorized host operator should plan a separate, reviewed migration from the rehearsal directory into a live deployment.
5. Keep the original archive unchanged until the restored data has been independently verified.

## Automated test coverage

Run `node --test` from `backend/`. `test/restore.test.js` creates synthetic archives in temporary directories and checks successful database/world restoration, refusal to overwrite an existing destination, and rejection of unexpected archive paths. These tests do not access Docker, production volumes, or customer data.

A passing local test suite does not replace a restore rehearsal on the actual host, verification of Docker named volumes/bind mounts, or an off-host backup recovery drill.
