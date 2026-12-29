import { cp, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { VitePlugin } from '@electron-forge/plugin-vite';
import { FusesPlugin } from '@electron-forge/plugin-fuses';
import { FuseV1Options, FuseVersion } from '@electron/fuses';

const frontendDirectory = path.dirname(fileURLToPath(import.meta.url));
const projectDirectory = path.resolve(frontendDirectory, '..');
const electronZipDirectory = process.env.BULK_MAIL_ELECTRON_ZIP_DIR;

async function stageDesktopResources(_config, { outputPaths }) {
  const backendSource = path.join(frontendDirectory, '.desktop-backend');
  const sharedSource = path.join(projectDirectory, 'shared');

  for (const outputPath of outputPaths) {
    const resourcesPath = path.join(outputPath, 'resources');
    const backendDestination = path.join(resourcesPath, 'backend');
    const sharedDestination = path.join(resourcesPath, 'shared');
    await mkdir(resourcesPath, { recursive: true });
    await rm(backendDestination, { recursive: true, force: true });
    await rm(sharedDestination, { recursive: true, force: true });
    await cp(backendSource, backendDestination, { recursive: true });
    await cp(sharedSource, sharedDestination, { recursive: true });
    await cp(
      path.join(frontendDirectory, 'build', 'icon.ico'),
      path.join(resourcesPath, 'icon.ico'),
    );
  }
}

const config = {
  outDir: 'package-staging',
  packagerConfig: {
    asar: true,
    icon: path.join(frontendDirectory, 'build', 'icon.ico'),
    ...(electronZipDirectory
      ? { electronZipDir: path.resolve(electronZipDirectory) }
      : {}),
  },
  makers: [],
  hooks: {
    postPackage: stageDesktopResources,
  },
  plugins: [
    new VitePlugin({
      // `build` can specify multiple entry builds, which can be Main process, Preload scripts, Worker process, etc.
      // If you are familiar with Vite configuration, it will look really familiar.
      build: [
        {
          // `entry` is just an alias for `build.lib.entry` in the corresponding file of `config`.
          entry: 'src/main.js',
          config: 'vite.main.config.mjs',
          target: 'main',
        },
        {
          entry: 'src/preload.js',
          config: 'vite.preload.config.mjs',
          target: 'preload',
        },
      ],
      renderer: [
        {
          name: 'main_window',
          config: 'vite.renderer.config.mjs',
        },
      ],
    }),
    // Fuses are used to enable/disable various Electron functionality
    // at package time, before code signing the application
    new FusesPlugin({
      version: FuseVersion.V1,
      [FuseV1Options.RunAsNode]: false,
      [FuseV1Options.EnableCookieEncryption]: true,
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
      [FuseV1Options.EnableNodeCliInspectArguments]: false,
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
      [FuseV1Options.OnlyLoadAppFromAsar]: true,
    }),
  ],
};

export default config;
