# Install Bulk Mail Pro

## Requirements

- Windows 10 or Windows 11, 64-bit
- An account permitted to install per-user Windows applications
- A network connection for email provider access and release update checks

Node.js and SQLite do not need to be installed separately.

## Install and start

1. Download the latest BulkMailPro-Setup installer from the official website or the GitHub Release.
2. Open the installer and choose an installation directory. The installer creates a Start Menu entry and a desktop shortcut.
3. Leave “Launch Bulk Mail Pro” selected to open the app.
4. On first launch, choose Create account and create the workspace administrator.
5. Add and test an SMTP account, then import contacts with documented consent before creating a campaign.

The local backend starts before the sign-in window appears. If its default port is occupied, it chooses an available loopback port. The app keeps the API bound to 127.0.0.1.

## Workspace files and uninstall

Bulk Mail Pro uses Electron’s userData directory, kept at:

    %APPDATA%\Bulk Mail Sender

The SQLite workspace is bulk-mail-sender.sqlite in that folder. The backend also stores its protected Windows credential key, media, and other local state there. Remembered sign-in tokens are encrypted with Windows secure storage.

Installing an update leaves this directory unchanged. Uninstalling the application also leaves it in place. To remove workspace data, first make a backup from Settings, uninstall the app, then delete the profile directory yourself.

For backups, use Settings → Database and backups. Store backups and exported contact data in a protected folder. A database backup does not replace an external copy of the credential key when you move the workspace to another Windows account.

## Existing installations

The profile path remains the same as the earlier Bulk Mail Sender desktop app, so an upgrade can reopen its existing database. The app runs the existing SQLite migrations when it starts. Keep a separate copy of the old profile before the first upgrade.

If you are moving a backend database rather than upgrading an installed desktop app, use the migration procedure in README.md and review the credential notes there.

## Public web features

The installed app starts only the private desktop API. Signup forms, public unsubscribe links, engagement tracking, and provider webhooks remain available through the standalone backend deployment described in README.md. Keep that service behind HTTPS and do not publish the desktop API port.

## Update prompts

Bulk Mail Pro checks the configured GitHub Releases feed after startup. When an update is available, the app notifies you and downloads it in the background. After the download finishes, choose Install and restart to apply it or Later to keep using the current version. The backend closes SQLite before the app exits for installation. Your workspace stays in the profile directory above.

Windows releases may be unsigned. Update files are checked against the SHA-512 hash in the GitHub release metadata. Install updates only from the configured Bulk Mail Pro GitHub repository.
