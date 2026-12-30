# Troubleshooting

## The app does not open

- Restart Windows and launch Bulk Mail Pro from the Start Menu.
- If the startup dialog says the backend failed, confirm that security software did not quarantine files under the installation folder.
- Reinstall the same signed release if the packaged backend or SQLite native module is missing.
- If another process owns the preferred API port, Bulk Mail Pro should select an available loopback port automatically. The API port can be set with BULK_MAIL_DESKTOP_API_PORT or --bulk-mail-api-port=<port>.
- For `npm start` failures, inspect `%APPDATA%\Bulk Mail Sender Development\logs\app.log` and `backend.log`. The development renderer is served by Vite and does not need a generated `.vite\renderer\main_window\index.html` file.

## Sign-in or workspace problems

- First launch requires creating the workspace administrator from the sign-in screen.
- The user profile is under %APPDATA%\Bulk Mail Sender. Do not delete or edit files in it while Bulk Mail Pro is running.
- Use Settings → Database and backups before restoring a backup. Restore signs out sessions and cancels active campaigns.
- If moving data to another Windows account, back up the database, media, and credential key. Windows-protected credentials are tied to the Windows user account.

## Update checks or installation fail

- Check that the official GitHub Release is published and contains the version metadata and setup executable.
- Check the system clock and network connection.
- Update downloads are validated against the SHA-512 metadata published with the GitHub release. Windows releases may be unsigned, so Windows Authenticode publisher verification is not configured.
- Contact the release owner with the app version and error text. Do not send a database, password, token, or signing key.

## Build errors

- Run npm ci in frontend and backend after changing their lockfiles.
- Confirm the Electron version in frontend/package.json supports the Node-API level required by the staged better-sqlite3 package.
- If better-sqlite3 fails to load, check the packaged version and Windows x64 prebuild. The build script validates their Node-API compatibility.
- If a future native dependency has no compatible prebuilt binary and must compile from source, install the Visual Studio C++ build tools and Python version required by node-gyp.
- If NSIS or Electron downloads fail, check build-machine network access and proxy settings.
- Ensure `release/BulkMailPro-Setup-${version}.exe` and `release/win-unpacked` exist after packaging.
- A release:win failure about GH_TOKEN means GitHub publishing credentials are missing. Set GH_TOKEN or GITHUB_TOKEN in the build environment, never in source files. CSC_LINK is optional.

## Email delivery problems

- Test the SMTP account from Settings and verify the provider's host, TLS mode, credentials, and sending limits.
- Review campaign status and recipient errors in Reports. Retry only temporary failures after confirming provider acceptance.
- Respect consent and suppression status. Never bypass provider throttling or resend uncertain submissions without checking the provider log.

For additional backend and campaign guidance, see README.md.
