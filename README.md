# Bulk Mail Pro

Bulk Mail Pro is a Windows desktop workspace for permission-based email campaigns. The Windows installer includes the Electron app, its local Node.js backend, production dependencies, and SQLite support. Users do not need to install Node.js or SQLite. The optional public service handles subscriber signup, unsubscribe links, engagement tracking, and provider feedback over HTTPS.

## Windows installation

Download and install the x64 package using [INSTALLATION.md](INSTALLATION.md). The desktop app starts its private loopback backend and stores workspace files in its Windows user profile.

## Development

Use Node.js 24 and npm. Install backend dependencies for tests and the optional public service:

```powershell
cd backend
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
npm ci
npm start
```

Start the Electron frontend. It launches the local desktop backend automatically:

```powershell
cd frontend
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
npm ci
npm start
```

The desktop backend owns authentication, encrypted SMTP credentials, contacts, campaigns, the delivery queue, reports, and backups. In development it uses backend/data/bulk-mail-sender.sqlite; in an installed app it uses %APPDATA%\Bulk Mail Sender\bulk-mail-sender.sqlite under Electron's userData folder. The profile folder remains stable to preserve data from previous installs.

- backend/.env configures the standalone backend and optional public service. Relative database paths resolve from backend.
- Set BULK_MAIL_DESKTOP_API_PORT or pass --bulk-mail-api-port=<port> to choose the desktop API port. If it is occupied, the desktop backend selects an available loopback port.

Keep SMTP credentials and integration secrets in the backend. The private desktop API stays bound to loopback and is not exposed to the renderer or a public reverse proxy.

Use **Create account** on the sign-in screen to set up the workspace or add another admin. For an existing workspace, run the desktop app and backend under the same operating system account. You can also add admins from **Admins** after signing in. Existing Super Admin and Administrator accounts can sign in as Admin after upgrading. Former non-admin accounts are disabled and their records are preserved. Generate and save a one-time recovery code from Settings. Electron can remember a sign-in by storing an encrypted backend session token in its user profile.

On Windows, the backend protects its SMTP encryption key with the Windows data protection API for the user account running the backend. The key, media, database, and remembered sign-in stay under the user profile. For a standalone backend, BULK_MAIL_CREDENTIAL_KEY can provide a base64-encoded 32-byte key. Keep the same key when moving the database or restoring SMTP credentials under a different service account.

Contacts use a profile with name, email, phone, postal address, company, and subscription status, with optional second email, phone, and postal address fields. The app blocks duplicate email addresses, phone numbers, and postal addresses when contacts are added, edited, or imported. Consent records stay internal. Contacts can be imported from CSV, XLSX, or TXT files. TXT imports accept one email address per line or `Name <email>` entries; imported contacts remain pending until consent is recorded. Campaign audiences can combine lists, saved segments, and individually selected subscribers.

## Transfer an existing desktop database

Close the old desktop app and stop the new backend. Before the new backend creates its database, run the following from the `backend` directory:

```powershell
npm run migrate:desktop -- "$env:APPDATA\Bulk Mail Sender\bulk-mail-sender.sqlite"
```

The migration snapshots the old SQLite file, upgrades the copy under `backend/data`, and preserves the original. It refuses to overwrite an existing backend database. Sign in with the same username and password afterward. Any SMTP account copied from the old Electron encryption needs its credentials entered and tested again. The migration pauses in-progress campaigns and preserves scheduled times.

## Run a campaign

1. Add an SMTP account, select TLS or STARTTLS, and test the connection. Use your provider’s approved credentials and authenticated sending domain. The Gmail, Outlook.com, and Microsoft 365 presets support OAuth2. Register an OAuth client with your provider and supply a refresh token authorized for SMTP. Custom and hosting servers can use a password or app password. [Outlook.com SMTP settings](https://support.microsoft.com/en-gb/outlook/pop-imap-and-smtp-settings-for-outlook-com?nochrome=true)
2. In **Settings → Campaign delivery**, enter your business mailing address, choose a delivery mode below and click **Save settings**.
3. Add or import contacts and organize them into lists or segments. For an address that has opted in, choose **Subscribed** when adding or editing the contact and enter the consent source and date. Otherwise use **Pending consent**. Imports stay pending by default. When every contact in an import has opted in using the same consent record, select **Mark all eligible imported contacts as subscribed** and enter the shared consent source and date; evidence is optional. Duplicate and suppressed addresses are not re-subscribed.
4. Choose or edit a library template, create a design in Email Builder, or import HTML. Use `{{name}}`, `{{first_name}}`, `{{last_name}}`, `{{full_name}}`, `{{email}}`, `{{company}}`, `{{phone}}`, and `{{unsubscribe_url}}`. First and last names are derived from the saved name. A fallback can be specified as `{{first_name | default: "there"}}`.
5. Create a campaign and choose your audience. Under **Message → Email footer**, use **Add logo** to upload or select an image and enter optional contact details. The logo is embedded in the email above the sender address and unsubscribe instructions.
6. Scroll through **Review** to check the message and footer. Save the draft to see the eligible count. A test email goes only to the signed-in user's email address. Queue the campaign or choose a time and IANA time zone.

Keep the backend running to submit scheduled campaigns. The desktop window can be closed. Overdue schedules are processed when the backend next starts. Queue counts and recipient states persist. The worker checks subscription and suppression before each submission and sends ready emails one at a time without an hourly cap or fixed delay. Your SMTP provider's limits still apply. Temporary SMTP failures use exponential backoff. Submissions interrupted before acceptance was recorded are marked **uncertain** and need to be reconciled against the provider log before any deliberate resend.

### Delivery modes

- **Direct SMTP** sends through your tested SMTP account without a website, tunnel or public API. Use a monitored reply inbox. The campaign reply-to takes priority, followed by the SMTP account reply-to and then the sender address. The footer asks recipients to reply with UNSUBSCRIBE. The `{{unsubscribe_url}}` placeholder and List-Unsubscribe header use a mailto link. Open and click tracking are off. Record each request in **Reporting → Suppression list** by entering the email, selecting **Unsubscribed** and clicking **Suppress address**. The app does not read your inbox.
- **SMTP with public service** is the original default. Enter the public HTTPS origin and use **Test public service** to verify it reaches the same workspace. This mode supports one-click HTTPS unsubscribe, open tracking and click tracking. Switching to Direct SMTP preserves your saved public service preferences.

Each campaign saves its mode when you queue or schedule it. Changing Settings leaves existing queues and schedules alone. To move an untouched public queue to Direct SMTP, open **Campaigns → Statistics → Switch to Direct SMTP**. This keeps the original recipients and pauses the campaign. Check for duplicate campaigns and verify the reply address before you **Resume** the intended campaign.

## Template library and email builder

Templates, drafts, favorites, and version history are stored in SQLite. The builder can import HTML and export a standalone HTML file with uploaded images embedded. Uploaded media is stored in the `media` directory next to the backend database. Keep that directory with the SQLite backup when transferring a workspace. Deleting an image from the library archives the asset so older designs and campaign snapshots can still use it.

Use **Check email** to find missing links, image sources, alt text, or an unsubscribe link. **Check live URLs** makes HEAD requests to up to 12 public HTTP(S) destinations and reports redirects or inconclusive responses separately. Test messages use the selected verified SMTP account and the single recipient entered in the dialog.

## Public HTTPS service

The standalone backend also serves signup forms, unsubscribe links, and provider events at http://127.0.0.1:3001 by default. These routes use the same backend database as its desktop API. To publish them, copy backend/.env.example to backend/.env if it does not already exist and set PUBLIC_URL to your HTTPS origin with no trailing slash. Set PORT to change the public listener port. The installed desktop backend stays private; run the standalone backend separately when hosting public HTTPS services.

Configure your HTTPS reverse proxy to forward to the public listener on port 3001. Keep the desktop API on port 3002 private. Use `TRUST_PROXY=1` only for a single trusted reverse proxy that overwrites forwarding headers. Exclude URL tokens in access logs or redact paths for unsubscribe, redirects, tracking pixels, and confirmations.

- **Unsubscribe.** The email body links to a confirmation page. The mail headers support the one-click HTTPS POST. Sender identification, a business address, and unsubscribe information are added to every campaign. Ensure the provider’s DKIM signature covers both unsubscribe headers for one-click inbox support. [RFC 8058](https://www.rfc-editor.org/rfc/rfc8058.html)
- **Tracking.** Turn on open pixels or click redirects in Settings before queuing a campaign. Messages identify when engagement tracking is active. Mail privacy features and automated link scanners can affect engagement counts.
- **Signup.** Set `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET` for your public hostname. Configure the `CONFIRM_SMTP_*` variables to send double-opt-in confirmations. Then publish a form and copy its iframe embed. GET requests show the confirmation page. Only its explicit POST opts the subscriber in. [Cloudflare Turnstile server-side validation](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/)
- **Mailgun events.** Set `MAILGUN_WEBHOOK_SIGNING_KEY` and register `/api/webhooks/mailgun` for delivered, failed, and complaint events. The service validates signatures and links feedback to the outbound Message-ID and recipient. [Mailgun webhook security](https://documentation.mailgun.com/docs/mailgun/user-manual/webhooks/securing-webhooks)
- **Other provider events.** A provider adapter can POST to `/api/provider-events` with `Authorization: Bearer <PROVIDER_WEBHOOK_SECRET>`. Use a random secret of at least 32 characters. Send `id` (the provider’s unique event ID), `provider`, `messageId` (the original Message-ID), `event` (`delivered`, `bounce`, or `complaint`), and optionally `recipient`. A bounce must include `category` (`hard`, `soft`, `invalid_email`, `mailbox_full`, `domain_error`, `temporary`, or `delivery_failure`). Only explicitly identified hard bounces, invalid addresses, and complaints trigger suppression.

SMTP acceptance is tracked as **submitted**. Confirmed delivery totals are populated by provider events. No public URL, CAPTCHA keys, SMTP credentials, signing certificate, or provider webhook is supplied by the installer.

## Reports and backups

Reports export to CSV, Excel, or PDF. Analytics and report date filters use UTC. Individual campaign statistics show submission outcomes and recorded engagement or delivery events. The Activity Logs and Notifications pages show workspace events. Activity entries can be hidden from the signed-in user's Dashboard and Activity Logs; audit records remain stored and available to backend cooldown checks.

Use Settings to take an online SQLite backup or schedule daily backups while the backend runs. The Super Admin can restore a backup from a supported earlier version or the current version. Restore preserves newer suppression records, signs out all sessions, and cancels restored active campaigns to avoid duplicate sends. Backups contain personal data and account hashes, and the SMTP secrets remain encrypted with the backend key. Store backups and the media directory in an access-controlled folder.

## Verify and build

```powershell
cd backend
npm test
cd ../frontend
npm run lint
npm run make
```

On Windows x64, the build stages production backend dependencies, verifies the better-sqlite3 Node-API binary against Electron, packages the app, and creates the NSIS installer at `release/BulkMailPro-Setup-${version}.exe`. It also creates release/win-unpacked. The build needs access to the Electron, npm, and NSIS sources on first use. A build is unsigned unless a Windows signing certificate is configured. See [BUILD.md](BUILD.md), [RELEASE.md](RELEASE.md), and [TROUBLESHOOTING.md](TROUBLESHOOTING.md).

The installer bundles the desktop backend. Users do not run a separate backend. The app stores its database and configuration in Electron userData; the installer leaves this directory in place when uninstalled. Update checks use the `Mukeshy5/Bulk-Mail-Pro` GitHub Releases repository. The app notifies users when an update is available, downloads it in the background, and asks before installing and restarting. Windows releases may be unsigned.

The test suites use temporary or in-memory databases. SMTP, CAPTCHA, and confirmation delivery use injected test transports. No test sends a real campaign or requires real provider credentials.
#   b u l k m a i l  
 
