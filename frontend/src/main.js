import { app, BrowserWindow, dialog, utilityProcess } from 'electron';
import { createWriteStream } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { autoUpdater } from 'electron-updater';
import { registerDesktopBridge } from './desktop-bridge.js';

const explicitProfile = app.commandLine.getSwitchValue('user-data-dir');
if (explicitProfile) {
  app.setPath('userData', path.resolve(explicitProfile));
} else {
  const profileName = app.isPackaged
    ? 'Bulk Mail Sender'
    : 'Bulk Mail Sender Development';
  app.setPath('userData', path.join(app.getPath('appData'), profileName));
}
const ownsWorkspace = app.requestSingleInstanceLock();
if (!ownsWorkspace) app.quit();

let mainWindow;
let stopBridge;
let backendProcess;
let backendPort;
let backendHasStarted = false;
let quitRequested = false;
let shutdownInProgress = false;
let restartCount = 0;
let restartTimer;
let startupPromise;
let startupLogStream;
let backendLogStream;
const recentBackendOutput = [];
const backendStartupTimeoutMs = 120000;

function backendEntry() {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'backend', 'index.js')
    : path.resolve(__dirname, '../../../backend/index.js');
}

function logStartup(message, detail) {
  const suffix =
    detail instanceof Error
      ? `\n${detail.stack || detail.message}`
      : detail
        ? `\n${JSON.stringify(detail)}`
        : '';
  const entry = `[${new Date().toISOString()}] [startup] ${message}${suffix}\n`;
  if (detail instanceof Error) console.error(entry.trimEnd());
  else console.info(entry.trimEnd());
  startupLogStream?.write(entry);
}

async function prepareStartupLog() {
  const logDirectory = path.join(app.getPath('userData'), 'logs');
  await mkdir(logDirectory, { recursive: true });
  startupLogStream = createWriteStream(path.join(logDirectory, 'app.log'), {
    flags: 'a',
  });
  startupLogStream.on('error', (error) => {
    console.error(
      'Could not write the application startup log:',
      error.message,
    );
    startupLogStream = undefined;
  });
  logStartup('Application starting.', {
    version: app.getVersion(),
    packaged: app.isPackaged,
    executablePath: process.execPath,
    resourcesPath: process.resourcesPath,
    appPath: app.getAppPath(),
    userDataPath: app.getPath('userData'),
    backendPath: backendEntry(),
    rendererPath: getRendererPath(),
  });
}

async function prepareBackendLog() {
  if (backendLogStream) return;
  const logDirectory = path.join(app.getPath('userData'), 'logs');
  await mkdir(logDirectory, { recursive: true });
  backendLogStream = createWriteStream(path.join(logDirectory, 'backend.log'), {
    flags: 'a',
  });
  backendLogStream.on('error', (error) => {
    console.error('Could not write the local backend log:', error.message);
    backendLogStream = undefined;
  });
}

function recordBackendOutput(source, chunk) {
  const value = String(chunk);
  if (!value) return;
  const entry = `[${new Date().toISOString()}] [${source}] ${value}`;
  recentBackendOutput.push(entry);
  while (recentBackendOutput.length > 40) recentBackendOutput.shift();
  backendLogStream?.write(entry);
  logStartup(`Backend ${source}: ${value.trimEnd()}`);
  if (source === 'stderr') console.error('Local backend:', value.trimEnd());
  else console.info('Local backend:', value.trimEnd());
}

function startupErrorDetail(error) {
  const message = error instanceof Error ? error.message : String(error);
  const output = recentBackendOutput.join('').trim().slice(-6000);
  return output ? `${message}\n\nBackend diagnostics:\n${output}` : message;
}

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function waitForBackendHealth(port, child, deadline) {
  while (Date.now() < deadline) {
    if (quitRequested) throw new Error('Bulk Mail Pro is shutting down.');
    if (backendProcess !== child)
      throw new Error('The local backend exited before becoming healthy.');
    try {
      const response = await fetch(`http://127.0.0.1:${port}/health`, {
        signal: AbortSignal.timeout(1000),
      });
      if (response.ok) {
        const result = await response.json();
        if (result?.ok === true && result.service === 'bulk-mail-desktop')
          return;
      }
    } catch {
      // The server may need a short moment after sending its ready message.
    }
    await wait(200);
  }
  throw new Error(
    'The local backend did not pass its health check within 2 minutes.',
  );
}

function launchBackend() {
  if (startupPromise) return startupPromise;
  const requestedPort =
    backendPort ||
    app.commandLine.getSwitchValue('bulk-mail-api-port') ||
    process.env.BULK_MAIL_DESKTOP_API_PORT ||
    process.env.DESKTOP_API_PORT ||
    '3002';
  const environment = {
    ...process.env,
    BULK_MAIL_DESKTOP_MODE: '1',
    BULK_MAIL_REGISTRATION_ROOT: app.getPath('userData'),
    DESKTOP_API_PORT: String(requestedPort),
  };
  if (app.isPackaged) {
    environment.BULK_MAIL_DB_PATH = path.join(
      app.getPath('userData'),
      'bulk-mail-sender.sqlite',
    );
  }

  startupPromise = (async () => {
    await prepareBackendLog();
    recentBackendOutput.length = 0;
    backendLogStream?.write(
      `\n[${new Date().toISOString()}] Starting local backend from ${backendEntry()}\n`,
    );
    return new Promise((resolve, reject) => {
      let settled = false;
      let healthCheckStarted = false;
      const deadline = Date.now() + backendStartupTimeoutMs;
      const child = utilityProcess.fork(backendEntry(), [], {
        cwd: app.isPackaged
          ? path.join(process.resourcesPath, 'backend')
          : path.resolve(__dirname, '../../../backend'),
        env: environment,
        serviceName: 'Bulk Mail Pro backend',
        stdio: 'pipe',
      });
      backendProcess = child;
      const timeout = setTimeout(() => {
        settle(
          new Error('The local backend did not become ready within 2 minutes.'),
        );
        child.kill();
      }, backendStartupTimeoutMs);
      const settle = (error, message) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        if (error) {
          reject(error);
        } else {
          backendPort = message.desktopPort;
          backendHasStarted = true;
          resolve(child);
        }
      };
      child.stdout?.on('data', (chunk) => recordBackendOutput('stdout', chunk));
      child.stderr?.on('data', (chunk) => recordBackendOutput('stderr', chunk));
      child.on('error', (error) => {
        logStartup('Could not launch the local backend.', error);
        settle(
          new Error(`Could not launch the local backend: ${error.message}`),
        );
      });
      child.on('message', (message) => {
        if (message?.type === 'backend-ready' && !healthCheckStarted) {
          healthCheckStarted = true;
          if (
            !Number.isInteger(message.desktopPort) ||
            message.desktopPort < 1
          ) {
            settle(
              new Error('The local backend returned an invalid API port.'),
            );
            child.kill();
            return;
          }
          void waitForBackendHealth(message.desktopPort, child, deadline)
            .then(() => settle(null, message))
            .catch((error) => {
              settle(error);
              child.kill();
            });
        } else if (message?.type === 'backend-failed') {
          settle(new Error(message.message || 'The local backend failed.'));
          child.kill();
        }
      });
      child.on('exit', (code, signal) => {
        logStartup('Local backend process exited.', { code, signal });
        if (!settled)
          settle(
            new Error(
              'The local backend exited during startup (' +
                code +
                (signal ? `, signal ${signal}` : '') +
                ').',
            ),
          );
        if (backendProcess === child) backendProcess = undefined;
        if (quitRequested || !backendHasStarted) return;
        scheduleBackendRestart(code);
      });
    });
  })().finally(() => {
    startupPromise = undefined;
  });
  return startupPromise;
}

function scheduleBackendRestart(code) {
  if (restartTimer || quitRequested) return;
  if (restartCount >= 3) {
    dialog.showErrorBox(
      'Bulk Mail Pro backend stopped',
      'The local backend stopped repeatedly (exit code ' +
        code +
        '). Restart Bulk Mail Pro to try again. See the backend.log file in the app data logs folder for details.',
    );
    return;
  }
  restartCount += 1;
  restartTimer = setTimeout(async () => {
    restartTimer = undefined;
    try {
      await launchBackend();
    } catch (error) {
      console.error('The local backend could not restart:', error.message);
      scheduleBackendRestart(-1);
    }
  }, 1000 * restartCount);
}

function enableUpdates() {
  if (!app.isPackaged) return;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.on('update-available', async (info) => {
    await dialog.showMessageBox(mainWindow, {
      type: 'info',
      buttons: ['OK'],
      defaultId: 0,
      cancelId: 0,
      message: 'Bulk Mail Pro ' + info.version + ' is available.',
      detail:
        'The update is downloading in the background. You can keep using Bulk Mail Pro while it downloads.',
    });
  });
  autoUpdater.on('update-downloaded', async (info) => {
    const choice = await dialog.showMessageBox(mainWindow, {
      type: 'info',
      buttons: ['Install and restart', 'Later'],
      defaultId: 1,
      cancelId: 1,
      message: 'Bulk Mail Pro ' + info.version + ' is ready to install.',
      detail: 'Your workspace data and settings will be kept.',
    });
    if (choice.response === 0) autoUpdater.quitAndInstall(false, true);
  });
  autoUpdater.on('error', (error) => {
    console.error('Could not check for Bulk Mail Pro updates:', error.message);
  });
  void autoUpdater.checkForUpdates().catch((error) => {
    console.error('Could not check for Bulk Mail Pro updates:', error.message);
  });
}

function getRendererPath() {
  return path.join(
    __dirname,
    `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`,
  );
}

const createWindow = () => {
  const rendererFileUrl = pathToFileURL(getRendererPath()).href;
  const developmentUrl = MAIN_WINDOW_VITE_DEV_SERVER_URL;
  const window = new BrowserWindow({
    width: 1180,
    height: 800,
    minWidth: 760,
    minHeight: 620,
    title: 'Bulk Mail Pro',
    icon: path.join(__dirname, '..', '..', 'build', 'icon.ico'),
    backgroundColor: '#020617',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWindow = window;

  window.once('ready-to-show', () => {
    logStartup('Startup window is ready to show.');
  });
  window.webContents.on('preload-error', (_event, preloadPath, error) => {
    logStartup('Preload script failed.', {
      preloadPath,
      error: error.stack || error.message,
    });
  });
  window.webContents.on(
    'did-fail-load',
    (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (isMainFrame)
        logStartup('Main renderer failed to load.', {
          errorCode,
          errorDescription,
          validatedURL,
        });
    },
  );
  window.webContents.on('render-process-gone', (_event, details) => {
    logStartup('Renderer process exited unexpectedly.', details);
  });
  window.webContents.on('console-message', (_event, details) => {
    if (details.level >= 2)
      logStartup('Renderer console message.', {
        level: details.level,
        message: details.message,
        lineNumber: details.lineNumber,
        sourceId: details.sourceId,
      });
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, url) => {
    const isAllowed = developmentUrl
      ? new URL(url).origin === new URL(developmentUrl).origin
      : url === rendererFileUrl;

    if (!isAllowed) {
      event.preventDefault();
    }
  });

  const load = developmentUrl
    ? window.loadURL(developmentUrl)
    : window.loadFile(getRendererPath());
  void load.catch((error) =>
    logStartup('Could not load the main renderer.', error),
  );

  window.on('closed', () => {
    if (mainWindow === window) {
      mainWindow = null;
    }
  });
};

if (ownsWorkspace)
  app
    .whenReady()
    .then(async () => {
      await prepareStartupLog();
      logStartup('Electron is ready.');
      return launchBackend();
    })
    .then(() => {
      stopBridge = registerDesktopBridge(
        () => mainWindow,
        () => backendPort,
      );
      createWindow();
      enableUpdates();
      app.on('second-instance', () => {
        if (mainWindow?.isMinimized()) mainWindow.restore();
        mainWindow?.focus();
      });

      app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) {
          createWindow();
        }
      });
    })
    .catch((error) => {
      logStartup('Application startup failed.', error);
      console.error('Failed to initialize Bulk Mail Pro.', error);
      dialog.showErrorBox(
        'Bulk Mail Pro could not start',
        startupErrorDetail(error),
      );
      app.quit();
    });

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', (event) => {
  quitRequested = true;
  clearTimeout(restartTimer);
  stopBridge?.();
  if (shutdownInProgress) {
    event.preventDefault();
    return;
  }
  if (!backendProcess) {
    backendLogStream?.end();
    startupLogStream?.end();
    return;
  }
  event.preventDefault();
  shutdownInProgress = true;
  const child = backendProcess;
  const forceStop = setTimeout(() => child.kill(), 30000);
  child.once('exit', () => {
    clearTimeout(forceStop);
    backendLogStream?.end();
    startupLogStream?.end();
    app.quit();
  });
  child.postMessage({ type: 'shutdown' });
});
