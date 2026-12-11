import { test } from 'node:test';
import assert from 'node:assert/strict';
import { releaseArtifact } from '../scripts/build-release.mjs';

const metadata = { applicationId: 'com.pistascruzadas.app', variantName: 'release', elements: [{ versionName: '1.0.0', versionCode: 1, outputFile: 'app-release.apk' }] };
test('release filename uses Gradle APK version', () => {
  assert.deepEqual(releaseArtifact(metadata), { outputFile: 'app-release.apk', filename: 'PistasCruzadas-v1.0.0.apk' });
});
test('release export rejects debug, unsigned, wrong application ID and invalid versions', () => {
  for (const input of [ { ...metadata, variantName: 'debug' }, { ...metadata, applicationId: 'com.pistascruzadas.onlinepoc' }, { ...metadata, elements: [{ ...metadata.elements[0], outputFile: 'app-release-unsigned.apk' }] }, { ...metadata, elements: [{ ...metadata.elements[0], versionName: '../x' }] } ]) {
    assert.throws(() => releaseArtifact(input));
  }
});
