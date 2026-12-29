import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  access,
  cp,
  mkdir,
  readFile,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises';

const frontendDirectory = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
);
const projectDirectory = path.resolve(frontendDirectory, '..');
const backendSource = path.join(projectDirectory, 'backend');
const backendStage = path.join(frontendDirectory, '.desktop-backend');
const iconPath = path.join(frontendDirectory, 'build', 'icon.ico');
const electronDirectory = path.join(
  frontendDirectory,
  'node_modules',
  'electron',
);
const requireFromBackend = createRequire(
  path.join(backendSource, 'package.json'),
);
const requireFromRebuild = createRequire(
  path.join(
    frontendDirectory,
    'node_modules',
    '@electron',
    'rebuild',
    'package.json',
  ),
);
const npmCli = path.join(
  path.dirname(process.execPath),
  'node_modules',
  'npm',
  'bin',
  'npm-cli.js',
);

function run(command, args, cwd) {
  execFileSync(command, args, {
    cwd,
    stdio: 'inherit',
  });
}

function makeIcon(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  const entries = [];
  const imageData = [];
  let offset = 6 + images.length * 16;
  for (const { size, bytes } of images) {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(size === 256 ? 0 : size, 0);
    entry.writeUInt8(size === 256 ? 0 : size, 1);
    entry.writeUInt8(0, 2);
    entry.writeUInt8(0, 3);
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(bytes.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    imageData.push(bytes);
    offset += bytes.length;
  }
  return Buffer.concat([header, ...entries, ...imageData]);
}

async function createIcon() {
  const sharp = requireFromBackend('sharp');
  const artwork = await readFile(
    path.join(frontendDirectory, 'src', 'assets', 'icon logo.png'),
  );
  const sizes = [16, 24, 32, 48, 64, 128, 256];
  const images = await Promise.all(
    sizes.map(async (size) => {
      const { data, info } = await sharp(artwork)
        .resize(size, size)
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      const xorStride = size * 4;
      const xor = Buffer.alloc(xorStride * size);
      for (let y = 0; y < size; y += 1) {
        const sourceStart = y * xorStride;
        const targetStart = (size - y - 1) * xorStride;
        for (let x = 0; x < size; x += 1) {
          const source = sourceStart + x * info.channels;
          const target = targetStart + x * 4;
          xor[target] = data[source + 2];
          xor[target + 1] = data[source + 1];
          xor[target + 2] = data[source];
          xor[target + 3] = data[source + 3];
        }
      }
      const maskStride = Math.ceil(size / 32) * 4;
      const andMask = Buffer.alloc(maskStride * size);
      const dib = Buffer.alloc(40);
      dib.writeUInt32LE(40, 0);
      dib.writeInt32LE(size, 4);
      dib.writeInt32LE(size * 2, 8);
      dib.writeUInt16LE(1, 12);
      dib.writeUInt16LE(32, 14);
      dib.writeUInt32LE(0, 16);
      dib.writeUInt32LE(0, 20);
      return {
        size,
        bytes: Buffer.concat([dib, xor, andMask]),
      };
    }),
  );
  await mkdir(path.dirname(iconPath), { recursive: true });
  await writeFile(iconPath, makeIcon(images));
}

async function stageBackend() {
  await rm(backendStage, { recursive: true, force: true });
  await mkdir(backendStage, { recursive: true });
  await cp(backendSource, backendStage, {
    recursive: true,
    filter(source) {
      const relative = path
        .relative(backendSource, source)
        .replaceAll('\\', '/');
      if (!relative) return true;
      return !(
        relative === 'node_modules' ||
        relative.startsWith('node_modules/') ||
        relative === 'data' ||
        relative.startsWith('data/') ||
        relative === 'test' ||
        relative.startsWith('test/') ||
        relative === '.env' ||
        relative === '.env.example' ||
        relative === '.gitignore' ||
        relative === 'migrate-desktop.js'
      );
    },
  });
  await cp(
    path.join(backendSource, 'node_modules'),
    path.join(backendStage, 'node_modules'),
    { recursive: true },
  );
  run(
    process.execPath,
    [
      npmCli,
      'prune',
      '--omit=dev',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
    ],
    backendStage,
  );
  const electronVersion = JSON.parse(
    await readFile(path.join(electronDirectory, 'package.json'), 'utf8'),
  ).version;
  const electronNapiVersion =
    requireFromRebuild('node-api-version').fromElectronVersion(electronVersion);
  const sqliteDirectory = path.join(
    backendStage,
    'node_modules',
    'better-sqlite3',
  );
  const binding = await readFile(
    path.join(sqliteDirectory, 'binding.gyp'),
    'utf8',
  );
  const requiredNapiVersion = Number(binding.match(/NAPI_VERSION=(\d+)/)?.[1]);
  if (
    !Number.isInteger(requiredNapiVersion) ||
    requiredNapiVersion > electronNapiVersion
  ) {
    throw new Error(
      'better-sqlite3 requires Node-API v' +
        requiredNapiVersion +
        ', but Electron ' +
        electronVersion +
        ' supports v' +
        electronNapiVersion +
        '.',
    );
  }
  const prebuildDirectory = path.join(sqliteDirectory, 'prebuilds');
  const windowsPrebuild = 'win32-x64.node';
  const prebuilds = await readdir(prebuildDirectory);
  if (!prebuilds.includes(windowsPrebuild)) {
    throw new Error('The Windows x64 better-sqlite3 prebuild is missing.');
  }
  for (const filename of prebuilds) {
    if (filename !== windowsPrebuild)
      await rm(path.join(prebuildDirectory, filename), {
        recursive: true,
        force: true,
      });
  }
}

async function verifyPackagedResources(packageDirectory) {
  const resourceDirectory = path.join(packageDirectory, 'resources');
  const requiredFiles = [
    path.join(resourceDirectory, 'icon.ico'),
    path.join(resourceDirectory, 'backend', 'index.js'),
    path.join(resourceDirectory, 'backend', 'package.json'),
    path.join(
      resourceDirectory,
      'backend',
      'node_modules',
      'better-sqlite3',
      'prebuilds',
      'win32-x64.node',
    ),
    path.join(resourceDirectory, 'shared', 'desktop-registration.js'),
  ];
  for (const filename of requiredFiles) {
    try {
      await access(filename);
    } catch {
      throw new Error(
        'The packaged application is missing a required runtime resource: ' +
          path.relative(packageDirectory, filename),
      );
    }
  }
}

async function writeUpdaterConfig(packageDirectory) {
  const builderConfig = JSON.parse(
    await readFile(
      path.join(frontendDirectory, 'electron-builder.json'),
      'utf8',
    ),
  );
  const github = builderConfig.publish?.find(
    (provider) => provider.provider === 'github',
  );
  if (!github?.owner || !github?.repo) {
    throw new Error(
      'electron-builder.json must define a GitHub owner and repository.',
    );
  }
  const updateConfig = [
    'provider: github',
    `owner: ${github.owner}`,
    `repo: ${github.repo}`,
    `releaseType: ${github.releaseType || 'release'}`,
    '',
  ].join('\n');
  await writeFile(
    path.join(packageDirectory, 'resources', 'app-update.yml'),
    updateConfig,
    'utf8',
  );
}

async function refreshUnpackedBuild(packageDirectory) {
  const unpackedDirectory = path.join(
    projectDirectory,
    'release',
    'win-unpacked',
  );
  await rm(unpackedDirectory, { recursive: true, force: true });
  await cp(packageDirectory, unpackedDirectory, { recursive: true });
  await verifyPackagedResources(unpackedDirectory);
}

async function main() {
  if (process.platform !== 'win32' || process.arch !== 'x64') {
    throw new Error('Build the Windows installer on a 64-bit Windows machine.');
  }
  const publish = process.argv.includes('--publish');
  if (publish && !process.env.GH_TOKEN && !process.env.GITHUB_TOKEN) {
    throw new Error('GitHub publishing requires GH_TOKEN or GITHUB_TOKEN.');
  }
  await createIcon();
  if (process.argv.includes('--icon-only')) return;
  await stageBackend();

  run(process.execPath, [npmCli, 'run', 'package'], frontendDirectory);

  const builder = path.join(
    frontendDirectory,
    'node_modules',
    'electron-builder',
    'cli.js',
  );
  const prepackaged = path.join(
    frontendDirectory,
    'package-staging',
    'Bulk Mail Pro-win32-x64',
  );
  await writeUpdaterConfig(prepackaged);
  await verifyPackagedResources(prepackaged);
  await refreshUnpackedBuild(prepackaged);
  const builderArguments = [
    '--win',
    'nsis',
    '--x64',
    '--prepackaged',
    prepackaged,
  ];
  if (publish) builderArguments.push('--publish', 'always');
  run(process.execPath, [builder, ...builderArguments], frontendDirectory);
}

main().catch((error) => {
  console.error('Windows packaging failed:', error.message);
  process.exitCode = 1;
});
