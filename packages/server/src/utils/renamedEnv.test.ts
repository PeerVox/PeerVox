import { describe, expect, it } from 'vitest';
import { legacyEnvKeysInUse, renamedEnvKey } from './renamedEnv.js';

describe('renamedEnvKey', () => {
  it('reads the new name when nothing is set', () => {
    expect(renamedEnvKey('UPDATE_CHECK', {})).toBe('PEERVOX_UPDATE_CHECK');
  });

  it('falls back to the old name when it is the only one set', () => {
    expect(renamedEnvKey('UPDATE_CHECK', { BACKSPACE_UPDATE_CHECK: 'false' })).toBe('BACKSPACE_UPDATE_CHECK');
  });

  it('prefers the new name when both are set', () => {
    const env = { PEERVOX_SOURCE_URL: 'https://new.example', BACKSPACE_SOURCE_URL: 'https://old.example' };
    expect(renamedEnvKey('SOURCE_URL', env)).toBe('PEERVOX_SOURCE_URL');
  });

  it('treats a blank new value as unset, as in an image built without a commit', () => {
    expect(renamedEnvKey('COMMIT', { PEERVOX_COMMIT: '', BACKSPACE_COMMIT: 'abc1234' })).toBe('BACKSPACE_COMMIT');
    expect(renamedEnvKey('COMMIT', { PEERVOX_COMMIT: '' })).toBe('PEERVOX_COMMIT');
  });
});

describe('legacyEnvKeysInUse', () => {
  it('lists only the old names that still decide something', () => {
    expect(
      legacyEnvKeysInUse({
        BACKSPACE_IMAGE_TAG: '1.15.0',
        BACKSPACE_INSTALL_CHANNEL: 'prebuilt',
        PEERVOX_INSTALL_CHANNEL: 'prebuilt',
        BACKSPACE_SOURCE_URL: '',
        PEERVOX_UPDATE_CHECK: 'false',
      })
    ).toEqual(['BACKSPACE_IMAGE_TAG']);
  });

  it('is empty on an instance that only uses the new names', () => {
    expect(legacyEnvKeysInUse({ PEERVOX_IMAGE_TAG: '1.15.0' })).toEqual([]);
  });
});
