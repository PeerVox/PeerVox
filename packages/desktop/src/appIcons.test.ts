import { describe, it, expect } from 'vitest';
import { iconFileForName, iconNameForBinary, resolveAppIcon, type AppIconDeps } from './appIcons';

/**
 * Icon resolution for the audio-source picker: `.desktop` files map a
 * binary to an icon name, icon themes map the name to a file. The
 * filesystem is faked so the lookup order is pinned without touching the
 * host's themes.
 */

const FILES: Record<string, Buffer> = {
  '/usr/share/applications/firefox.desktop': Buffer.from('[Desktop Entry]\nName=Firefox\nExec=firefox %u\nIcon=firefox\n'),
  '/usr/share/applications/spotify.desktop': Buffer.from('[Desktop Entry]\nName=Spotify\nExec=/usr/bin/flatpak run com.spotify.Client\nIcon=com.spotify.Client\n'),
  '/usr/share/applications/other.desktop': Buffer.from('[Desktop Entry]\nName=Other\nExec=other --flag\nIcon=other\n'),
  '/usr/share/icons/breeze/48x48/apps/firefox.png': Buffer.from('firefox-png'),
  '/usr/share/icons/breeze/scalable/apps/com.spotify.Client.svg': Buffer.from('<svg/>'),
  '/usr/share/icons/hicolor/48x48/apps/other.png': Buffer.from('other-png'),
};

function deps(overrides: Partial<AppIconDeps> = {}): AppIconDeps {
  return {
    dataHome: '/home/test/.local/share',
    dataDirs: ['/usr/share'],
    home: '/home/test',
    iconTheme: 'breeze',
    readFile: (path) => {
      const file = FILES[path];
      if (!file) throw new Error(`ENOENT ${path}`);
      return file;
    },
    exists: (path) => path in FILES,
    readdir: (path) => {
      if (path === '/usr/share/applications') return Object.keys(FILES).filter((f) => f.startsWith(path)).map((f) => f.slice(path.length + 1));
      throw new Error(`ENOENT ${path}`);
    },
    ...overrides,
  };
}

describe('iconNameForBinary', () => {
  it('finds the Icon= of the .desktop entry whose Exec= names the binary', () => {
    expect(iconNameForBinary('firefox', deps())).toBe('firefox');
    expect(iconNameForBinary('other', deps())).toBe('other');
  });

  it('matches a bare binary against a path-qualified Exec=', () => {
    expect(iconNameForBinary('flatpak', deps())).toBe('com.spotify.Client');
  });

  it('matches a Flatpak --command= binary', () => {
    const flatpakDeps = deps({
      readFile: (path) => {
        if (path === '/usr/share/applications/spotify.desktop') {
          return Buffer.from('[Desktop Entry]\nName=Spotify\nExec=/usr/bin/flatpak run --command=spotify com.spotify.Client\nIcon=com.spotify.Client\n');
        }
        return FILES[path] ?? (() => { throw new Error(`ENOENT ${path}`); })();
      },
    });
    expect(iconNameForBinary('spotify', flatpakDeps)).toBe('com.spotify.Client');
  });

  it('returns null when no entry names the binary', () => {
    expect(iconNameForBinary('spotify', deps())).toBeNull();
    expect(iconNameForBinary('missing', deps())).toBeNull();
  });
});

describe('iconFileForName', () => {
  it('prefers the active theme and raster sizes over scalable', () => {
    expect(iconFileForName('firefox', deps())).toBe('/usr/share/icons/breeze/48x48/apps/firefox.png');
    expect(iconFileForName('com.spotify.Client', deps())).toBe('/usr/share/icons/breeze/scalable/apps/com.spotify.Client.svg');
  });

  it('falls back to hicolor when the active theme lacks the icon', () => {
    expect(iconFileForName('other', deps())).toBe('/usr/share/icons/hicolor/48x48/apps/other.png');
  });

  it('returns null when no theme has the icon', () => {
    expect(iconFileForName('missing', deps())).toBeNull();
  });
});

describe('resolveAppIcon', () => {
  it('resolves by binary through the .desktop file', () => {
    expect(resolveAppIcon('firefox', undefined, deps())).toBe(
      `data:image/png;base64,${Buffer.from('firefox-png').toString('base64')}`,
    );
  });

  it('prefers the node icon-name over the .desktop lookup', () => {
    expect(resolveAppIcon('firefox', 'com.spotify.Client', deps())).toBe(
      `data:image/svg+xml;base64,${Buffer.from('<svg/>').toString('base64')}`,
    );
  });

  it('returns null when nothing resolves', () => {
    expect(resolveAppIcon('missing', undefined, deps())).toBeNull();
    expect(resolveAppIcon(undefined, undefined, deps())).toBeNull();
  });

  it('caches per deps object: a repeat lookup does no filesystem work', () => {
    let reads = 0;
    let existsCalls = 0;
    let readdirCalls = 0;
    const counting = deps({
      readFile: (path) => { reads++; return FILES[path] ?? (() => { throw new Error(`ENOENT ${path}`); })(); },
      exists: (path) => { existsCalls++; return path in FILES; },
      readdir: (path) => { readdirCalls++; return Object.keys(FILES).filter((f) => f.startsWith(path)).map((f) => f.slice(path.length + 1)); },
    });
    expect(resolveAppIcon('firefox', undefined, counting)).not.toBeNull();
    const afterFirst = { reads, existsCalls, readdirCalls };
    expect(resolveAppIcon('firefox', undefined, counting)).not.toBeNull();
    expect(iconNameForBinary('firefox', counting)).toBe('firefox');
    expect(iconFileForName('firefox', counting)).toBe('/usr/share/icons/breeze/48x48/apps/firefox.png');
    expect({ reads, existsCalls, readdirCalls }).toEqual(afterFirst);
  });
});
