# Build Bulk Mail Pro for Windows

## Build machine

- Windows 10 or 11, x64
- Node.js 24 and npm
- Git checkout with the frontend and backend package locks
- Network access for locked npm packages and first-time Electron / NSIS downloads
- A Windows signing certificate for a production release; local testing builds may be unsigned

The build script stages only backend runtime files and production dependencies, checks better-sqlite3's required Node-API version against the Electron version in frontend/package.json, packages the Electron app, and then creates a 64-bit NSIS installer. The current better-sqlite3 13.2.0 Windows x64 binary uses Node-API v10, which Electron 45 supports. The script keeps that Windows prebuild and removes binaries for other platforms.

## Install build dependencies

From the project root, run:

    cd backend
    npm ci
    cd ../frontend
    npm ci

The packaging script creates frontend/.desktop-backend as a temporary production stage. Electron Forge's `postPackage` hook copies it to `resources/backend` and copies `shared` to `resources/shared`. Electron Builder creates the NSIS installer from that same packaged app directory. The script checks the backend entry point, shared registration module, and Windows x64 SQLite binary before building, then refreshes `release/win-unpacked` for startup testing.

The build does not copy `backend/.env`, test files, or the development database into the installer. Set `BULK_MAIL_ELECTRON_ZIP_DIR` to a folder containing the matching Electron ZIP for an offline build; normal builds can download the archive as usual.

## Test and package

From the project root, run:

    cd backend
    npm test
    cd ../frontend
    .\node_modules\.bin\oxlint.cmd
    .\node_modules\.bin\oxfmt.cmd --check src/main.js scripts/build-windows.mjs electron-builder.json
    npm run make

The release workflow runs oxlint across all frontend files and checks formatting on the release-related files. The repository-wide `npm run lint` also checks formatting for unrelated files that are currently not formatted.

The output is:

    `release/BulkMailPro-Setup-${version}.exe`
    release/win-unpacked/

The setup file is an assisted per-user installer with a changeable installation directory, desktop and Start Menu shortcuts, and an uninstall entry. The user profile is kept when the app is updated or uninstalled.

The Windows icon is generated from frontend/src/assets/icon logo.png. The backend is placed beside app resources so its Windows x64 SQLite N-API binary loads in Electron.

## Packaged runtime

- Electron main process starts backend/index.js with Electron’s utility process.
- The backend binds the desktop API to loopback, reports its ready port, and passes an HTTP health check before the renderer loads.
- A port collision causes the desktop API to select an available local port.
- better-sqlite3's N-API level and Windows x64 prebuild are checked before packaging, avoiding an unnecessary V8 ABI rebuild.
- SQLite, the credential key, media, and remembered sign-in remain in Electron userData.
- The preload exposes specific IPC operations. Renderer Node integration stays disabled, context isolation stays enabled, and pop-up navigation is blocked.
- The optional public service is launched separately with the standalone backend.

## Production configuration

Windows code signing is optional. If a certificate is available, set CSC_LINK to its protected location or supported encoded value and set CSC_KEY_PASSWORD through the build environment or secret store. Do not commit certificate files or passwords.

For an unsigned local build, run npm run make. To publish manually, set GH_TOKEN (or GITHUB_TOKEN) and run:

    npm run release:win

The script requires GitHub publishing authentication. A signing certificate is optional. Pushing a tag such as v1.0.1 that matches frontend/package.json runs the Windows release workflow, which tests, builds, publishes, and verifies the release assets.

## Release artifacts

Keep the installer and release/win-unpacked for internal validation. A successful local package build is not evidence that the app has been tested on a clean Windows 10 and Windows 11 machine.

For signing and release steps, see RELEASE.md. For startup or package errors, see TROUBLESHOOTING.md.
