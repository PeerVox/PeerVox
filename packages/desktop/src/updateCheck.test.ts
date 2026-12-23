import { describe, expect, it, vi } from 'vitest';
import type { AppUpdater } from 'electron-updater';
import { checkForUpdates, stableReplacesCandidate } from './updateCheck';

const netFetch = vi.hoisted(() => vi.fn());
vi.mock('electron', () => ({ net: { fetch: netFetch } }));

describe('stableReplacesCandidate', () => {
  it.each([
    ['v1.15.0', '1.15.0-rc.2', true],
    ['v1.15.1', '1.15.0-rc.2', true],
    ['v1.16.0', '1.15.3-rc.1', true],
    ['v2.0.0', '1.15.0-rc.2', true],
    ['v1.14.9', '1.15.0-rc.2', false],
    ['v1.9.0', '1.10.0-rc.1', false],
  ])('%s over %s: %s', (tag, version, expected) => {
    expect(stableReplacesCandidate(tag, version)).toBe(expected);
  });

  it('is false for anything that is not a stable tag and a candidate', () => {
    expect(stableReplacesCandidate('v1.16.0-rc.1', '1.15.0-rc.2')).toBe(false);
    expect(stableReplacesCandidate('v1.16.0', '1.15.0')).toBe(false);
    expect(stableReplacesCandidate('v1.16.0', '1.15.0-nightly.20261223.1')).toBe(false);
  });
});

describe('checkForUpdates', () => {
  function fakeUpdater(version: string, allowPrerelease: boolean) {
    const updater = {
      currentVersion: { version },
      allowPrerelease,
      checkForUpdates: vi.fn().mockResolvedValue(null),
    };
    return { updater, asAppUpdater: updater as unknown as AppUpdater };
  }

  it('looks at stable releases once the version of the candidate is out', async () => {
    const { updater, asAppUpdater } = fakeUpdater('1.15.0-rc.2', true);
    await checkForUpdates(asAppUpdater, async () => 'v1.15.0');
    expect(updater.allowPrerelease).toBe(false);
    expect(updater.checkForUpdates).toHaveBeenCalledOnce();
  });

  it('keeps following candidates while the stable release is older', async () => {
    const { updater, asAppUpdater } = fakeUpdater('1.15.0-rc.1', true);
    await checkForUpdates(asAppUpdater, async () => 'v1.14.0');
    expect(updater.allowPrerelease).toBe(true);
    expect(updater.checkForUpdates).toHaveBeenCalledOnce();
  });

  it('goes back to candidates when the stable release can no longer be read', async () => {
    const { updater, asAppUpdater } = fakeUpdater('1.15.0-rc.1', false);
    await checkForUpdates(asAppUpdater, async () => null);
    expect(updater.allowPrerelease).toBe(true);
    expect(updater.checkForUpdates).toHaveBeenCalledOnce();
  });

  it.each([
    ['a stable tag', () => Response.json({ tag_name: 'v1.15.0' }), false],
    ['a web page, as when there is no stable release', () => new Response('<html></html>'), true],
    ['an error status', () => new Response('', { status: 503 }), true],
    ['no answer', () => Promise.reject(new Error('offline')), true],
  ])('reads GitHub: %s', async (_label, answer, allowPrerelease) => {
    netFetch.mockImplementationOnce(async () => answer());
    const { updater, asAppUpdater } = fakeUpdater('1.15.0-rc.2', true);
    await checkForUpdates(asAppUpdater);
    expect(netFetch).toHaveBeenLastCalledWith(
      'https://github.com/PeerVox/PeerVox/releases/latest',
      expect.objectContaining({ headers: { Accept: 'application/json' } })
    );
    expect(updater.allowPrerelease).toBe(allowPrerelease);
    expect(updater.checkForUpdates).toHaveBeenCalledOnce();
  });

  it.each([
    ['1.15.0', false],
    ['1.15.0-nightly.20261223.1', true],
  ])('leaves %s on its own channel, without asking GitHub twice', async (version, allowPrerelease) => {
    const { updater, asAppUpdater } = fakeUpdater(version, allowPrerelease);
    const latestStableTag = vi.fn();
    await checkForUpdates(asAppUpdater, latestStableTag);
    expect(latestStableTag).not.toHaveBeenCalled();
    expect(updater.allowPrerelease).toBe(allowPrerelease);
    expect(updater.checkForUpdates).toHaveBeenCalledOnce();
  });
});
