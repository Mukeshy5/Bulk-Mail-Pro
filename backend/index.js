import dotenv from 'dotenv';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createDesktopApp } from './src/desktop-app.js';
import {
  createApp as createPublicApp,
  createConfirmationSender,
} from './src/public-app.js';
import { openDatabase } from './src/database.js';
import { backendDirectory, databasePath } from './src/data-path.js';
import { loadCredentialStore } from './src/credential-store.js';
import { createDeliveryWorker } from './src/delivery-service.js';
import { automaticBackup } from './src/backup-service.js';
import { validateBackendConfig } from './src/config.js';
import {
  publishDesktopRegistrationKey,
  removeDesktopRegistrationKey,
} from '../shared/desktop-registration.js';

export async function startServices(config) {
  const desktopMode = config.BULK_MAIL_DESKTOP_MODE === '1';
  const { desktopPort, publicPort, confirmationPort } =
    validateBackendConfig(config);

  const filename = databasePath(config);
  await mkdir(path.dirname(filename), { recursive: true, mode: 0o700 });
  const credentials = await loadCredentialStore(
    path.dirname(filename),
    config.BULK_MAIL_CREDENTIAL_KEY,
  );
  const db = openDatabase(filename);
  const servers = [];
  let worker;
  let maintenance;
  let maintenanceWork;
  let restoreWork;
  let closing = false;
  let shutdown;

  function close() {
    if (!shutdown) {
      closing = true;
      clearInterval(maintenance);
      const listeners = servers
        .filter((server) => server.listening)
        .map((server) => new Promise((resolve) => server.close(resolve)));
      shutdown = Promise.allSettled([
        ...listeners,
        restoreWork,
        maintenanceWork,
        worker?.stop(),
      ]).then(() => {
        if (db.open) db.close();
      });
    }
    return shutdown;
  }

  function restoreWithWorker(run) {
    if (closing || restoreWork)
      return { ok: false, error: 'The backend is busy. Try again shortly.' };
    restoreWork = (async () => {
      try {
        await worker?.stop();
        await maintenanceWork;
        return await run();
      } finally {
        if (!closing) worker?.start();
      }
    })().finally(() => {
      restoreWork = null;
    });
    return restoreWork;
  }

  try {
    const registrationKey = randomBytes(32).toString('base64url');
    const desktop = createDesktopApp(db, {
      ...credentials,
      registrationKey,
      isRestoring: () => Boolean(restoreWork),
      restoreWithWorker,
    });
    const listeners = desktopMode
      ? [[desktop, desktopPort, true]]
      : [
          [desktop, desktopPort, false],
          [
            createPublicApp(db, config, {
              sendConfirmation: createConfirmationSender(
                config,
                confirmationPort,
              ),
            }),
            publicPort,
            false,
          ],
        ];
    let actualDesktopPort;
    for (const [router, port, allowPortFallback] of listeners) {
      const server = createServer(router);
      servers.push(server);
      try {
        const listeningPort = await listen(server, port);
        if (router === desktop) actualDesktopPort = listeningPort;
      } catch (error) {
        if (!allowPortFallback || error.code !== 'EADDRINUSE') throw error;
        console.warn(
          'Desktop API port ' +
            port +
            ' is occupied; choosing an available local port.',
        );
        actualDesktopPort = await listen(server, 0);
      }
    }
    try {
      await publishDesktopRegistrationKey(
        actualDesktopPort,
        registrationKey,
        config.BULK_MAIL_REGISTRATION_ROOT,
      );
    } catch (error) {
      console.error('Could not publish the desktop registration key:', error.code || error.name);
    }
    worker = createDeliveryWorker(db, { decrypt: credentials.decrypt });
    worker.start();
    maintenance = setInterval(() => {
      if (restoreWork || maintenanceWork) return;
      maintenanceWork = automaticBackup(db)
        .catch((error) =>
          console.error('Automatic backup failed:', error.code || error.name),
        )
        .finally(() => {
          maintenanceWork = null;
        });
    }, 15000);
    const removeRegistrationKey = () =>
      removeDesktopRegistrationKey(
        actualDesktopPort,
        config.BULK_MAIL_REGISTRATION_ROOT,
      );
    const shutdownWithRegistrationCleanup = async () => {
      await close();
      await removeRegistrationKey();
    };
    process.parentPort?.on('message', (event) => {
      if (event.data?.type === 'shutdown')
        void shutdownWithRegistrationCleanup().finally(() => process.exit(0));
    });
    process.parentPort?.postMessage({
      type: 'backend-ready',
      desktopPort: actualDesktopPort,
      filename,
    });
    return {
      close: shutdownWithRegistrationCleanup,
      desktopPort: actualDesktopPort,
      publicPort: desktopMode ? null : publicPort,
      filename,
    };
  } catch (error) {
    await close();
    throw error;
  }
}

function listen(server, port) {
  return new Promise((resolve, reject) => {
    const onError = (error) => {
      server.off('listening', onListening);
      reject(error);
    };
    const onListening = () => {
      server.off('error', onError);
      resolve(server.address().port);
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, '127.0.0.1');
  });
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  dotenv.config({ path: path.join(backendDirectory, '.env'), quiet: true });
  try {
    const service = await startServices(process.env);
    console.log(
      'Desktop API listening on http://127.0.0.1:' + service.desktopPort,
    );
    if (service.publicPort !== null) {
      console.log(
        'Public service listening on http://127.0.0.1:' + service.publicPort,
      );
    }
    console.log('Backend database:', service.filename);
    process.once('SIGINT', () => void service.close());
    process.once('SIGTERM', () => void service.close());
  } catch (error) {
    console.error('Could not start the backend:', error.message);
    process.parentPort?.postMessage({
      type: 'backend-failed',
      message: error.message,
    });
    process.exitCode = 1;
  }
}
