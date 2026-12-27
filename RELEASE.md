# Sign, publish, and update

## Before a release

1. Choose the next semantic app version in frontend/package.json and update frontend/package-lock.json.
2. Review and commit the source changes.
3. Run the backend tests and frontend lint.
4. Build on Windows x64 with a valid code-signing certificate and test the resulting installer on clean Windows 10 and Windows 11 machines.
5. Confirm login, automatic backend startup, SQLite reads and writes, contact import, campaign creation, SMTP test, scheduling, exports, restart, update prompts, and uninstall data preservation.

Do not include .env files, user databases, credentials, release tokens, or signing certificates in the release.

## Signed GitHub release

The electron-builder configuration points the updater at the Mukeshy5/bulkmail GitHub Releases repository. Provide the certificate using CSC_LINK and its password using CSC_KEY_PASSWORD when required. Provide a fine-scoped GitHub token through GH_TOKEN or GITHUB_TOKEN.

From frontend, run npm run release:win. The script validates the SQLite Node-API binary for Electron, packages the app, signs the Windows executable and installer when signing is configured, creates the NSIS x64 setup package, and uploads the installer plus update metadata to the GitHub Release feed.

For a manual release, build with npm run make, inspect the files in release, and upload the signed setup executable and electron-builder metadata for version 1.0.0. Keep the uploaded metadata and installer together. Do not replace a published version’s assets with different bytes.

Use a published GitHub Release as the trusted update source. A release should be marked non-draft and available to the intended users before they check for updates. Verify the GitHub asset hashes and Windows signature after upload.

## Update behavior

The desktop app checks for a newer version after startup. It asks the user before downloading and again before installing. The updater validates the published package integrity metadata and Windows code signature. A signature mismatch is an update failure; do not disable verification to work around it.

The update installer replaces application files only. The database and preferences remain in Electron userData and are not part of the installer. Do not publish update artifacts over HTTP or from an untrusted mirror.

## Signing certificate continuity

Keep the same organization certificate identity across releases so installed Windows clients can verify updates. Protect the certificate and password as release secrets, rotate them only with a planned migration, and document the signer name for support. Local unsigned builds are for development and installation checks only; they cannot serve as signed production updates.
