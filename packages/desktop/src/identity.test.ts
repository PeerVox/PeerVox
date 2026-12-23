import { describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';
import { APP_ID, APP_NAME, DEEP_LINK_SCHEMES, REPOSITORY_URL, deepLinkFromArgs, instanceUrlFromEnv, normalizeDeepLink } from './identity';

const root = path.resolve(__dirname, '..');
const builder = fs.readFileSync(path.join(root, 'electron-builder.yml'), 'utf8');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as { desktopName: string; homepage: string };

/** The value of a top-level or nested scalar key in electron-builder.yml. */
function builderValue(key: string): string | undefined {
  return new RegExp(`^\\s*${key}:\\s*(\\S.*?)\\s*$`, 'm').exec(builder)?.[1];
}

describe('identity and installer configuration', () => {
  it('agree on the app name and id', () => {
    expect(builderValue('productName')).toBe(APP_NAME);
    expect(builderValue('executableName')).toBe(APP_NAME);
    expect(builderValue('appId')).toBe(APP_ID);
    expect(manifest.desktopName).toBe(`${APP_ID}.desktop`);
    expect(builderValue('syncDesktopName')).toBe('true');
  });

  it('agree on the URL schemes', () => {
    const schemes = /schemes:\n((?:\s+- .*\n)+)/.exec(builder)?.[1]?.trim().split(/\s*- /).filter(Boolean);
    expect(schemes?.map((scheme) => scheme.trim())).toEqual([...DEEP_LINK_SCHEMES]);
  });

  it('agree on the repository updates come from', () => {
    expect(`https://github.com/${builderValue('owner')}/${builderValue('repo')}`).toBe(REPOSITORY_URL);
    expect(manifest.homepage).toBe(REPOSITORY_URL);
  });

  it('keep the Windows installer GUID of the Backspace releases, so they upgrade in place', () => {
    expect(builderValue('guid')).toBe('18bd991c-16dc-5c01-9e7c-2a4c1380dba6');
  });
});

describe('instance URL from the environment', () => {
  it('reads the new name, then the old one', () => {
    expect(instanceUrlFromEnv({ PEERVOX_URL: 'https://new.example' })).toBe('https://new.example');
    expect(instanceUrlFromEnv({ BACKSPACE_URL: 'https://old.example' })).toBe('https://old.example');
    expect(instanceUrlFromEnv({ PEERVOX_URL: 'https://new.example', BACKSPACE_URL: 'https://old.example' })).toBe('https://new.example');
  });

  it('is null when unset or blank', () => {
    expect(instanceUrlFromEnv({})).toBeNull();
    expect(instanceUrlFromEnv({ PEERVOX_URL: '' })).toBeNull();
  });
});

describe('deep links', () => {
  it('accepts both schemes and normalizes to the one every web client knows', () => {
    expect(normalizeDeepLink('peervox://join/abc')).toBe('backspace://join/abc');
    expect(normalizeDeepLink('backspace://channel/1/2')).toBe('backspace://channel/1/2');
  });

  it('rejects anything else', () => {
    expect(normalizeDeepLink('https://example.com')).toBeNull();
    expect(normalizeDeepLink('peervox:join')).toBeNull();
  });

  it('finds the link among launch arguments', () => {
    expect(deepLinkFromArgs(['/opt/PeerVox/PeerVox', '--hidden', 'peervox://join/abc'])).toBe('backspace://join/abc');
    expect(deepLinkFromArgs(['/opt/PeerVox/PeerVox'])).toBeNull();
  });
});
