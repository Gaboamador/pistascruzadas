import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export function releaseArtifact(metadata) {
  if (metadata.applicationId !== 'com.pistascruzadas.app' || metadata.variantName !== 'release' || metadata.elements?.length !== 1) {
    throw new Error('Unexpected release APK metadata.');
  }
  const { versionName, versionCode, outputFile } = metadata.elements[0];
  if (typeof versionName !== 'string' || !/^\d+\.\d+\.\d+$/.test(versionName) || !Number.isSafeInteger(versionCode) || versionCode < 1 || typeof outputFile !== 'string' || basename(outputFile) !== outputFile || outputFile !== 'app-release.apk') {
    throw new Error('Unexpected version or signed APK output.');
  }
  return { outputFile, filename: `PistasCruzadas-v${versionName}.apk` };
}

function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} failed (${result.status ?? result.signal}).`);
}

function main() {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const android = join(root, 'android');
  if (!existsSync(join(android, 'keystore.properties'))) {
    throw new Error('Create android/keystore.properties using the example before building release.');
  }
  const gradle = process.platform === 'win32' ? 'gradlew.bat' : './gradlew';
  run('npm', ['run', 'build:android'], root);
  run(gradle, [':app:assembleRelease'], android);
  const output = join(android, 'app', 'build', 'outputs', 'apk', 'release');
  const metadata = JSON.parse(readFileSync(join(output, 'output-metadata.json'), 'utf8'));
  const { outputFile, filename } = releaseArtifact(metadata);
  const releases = join(root, 'releases');
  mkdirSync(releases, { recursive: true });
  const destination = join(releases, filename);
  copyFileSync(join(output, outputFile), destination);
  console.log(`\nRelease APK: ${destination}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try { main(); } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
