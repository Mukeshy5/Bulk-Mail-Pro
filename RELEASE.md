# GitHub releases and automatic updates

## Publish a release

Set the next semantic version in `frontend/package.json` and `frontend/package-lock.json`, run the backend tests and frontend lint, and commit the release changes. Push a matching version tag such as `v1.0.2` to start `.github/workflows/release-windows.yml`.

The workflow installs the locked backend and frontend dependencies on a Windows x64 runner, runs the backend tests, checks all frontend files with oxlint, checks formatting on the release-related files, builds the NSIS installer, publishes to `Mukeshy5/Bulk-Mail-Pro`, then verifies the packaged update feed and published assets. It passes GitHub's `GITHUB_TOKEN` to electron-builder as `GH_TOKEN`. The workflow has `contents: write` permission for release publication.

For a manual Windows release, install dependencies with `npm ci` in `backend` and `frontend`, then run `npm run release:win` from `frontend` with `GH_TOKEN` or `GITHUB_TOKEN` set. Signing is optional. Set `CSC_LINK` and `CSC_KEY_PASSWORD` only when you want a signed installer. Never commit tokens, certificates, passwords, `.env` files, or user databases.

The release must be a published, non-draft GitHub Release. Keep the setup executable and its `latest.yml` metadata together. The workflow also checks the installer blockmap. Do not replace a published version's assets with different bytes.

## User update behavior

Packaged desktop apps check GitHub Releases for updates on startup. When a newer release is found, Bulk Mail Pro tells the user and downloads it in the background while the current app remains usable. When the download is complete, the user can install and restart now or later.

Before restarting for an update, the app asks its local backend to stop accepting requests, finish current database work, and close SQLite. The installer replaces application files only. The database, credentials, media, and remembered sign-in remain in the stable Electron `userData` directory under the user's app data. Updating or uninstalling does not delete that profile.

Windows code-signature verification is disabled to support unsigned releases. electron-updater still validates the update file against the SHA-512 hash in the release metadata. Publish updates only from the configured GitHub repository and do not serve update files from an untrusted mirror.
