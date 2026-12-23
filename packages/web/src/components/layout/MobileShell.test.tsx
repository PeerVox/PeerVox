import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { InstanceInfoResponse } from '@backspace/shared';

// Stub AudioManager to avoid AudioWorkletNode reference error in jsdom.
// Reached transitively via the voice screens and stores.
vi.mock('../../audio/AudioManager', () => ({
  AudioManager: {
    getInstance: vi.fn().mockReturnValue({
      setOutputDevice: vi.fn(),
      setVolume: vi.fn(),
    }),
  },
}));

import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { api } from '../../api/client';
import { __resetHomeInstanceInfoForTests } from '../../hooks/useHomeInstanceInfo';
import { useAuthStore } from '../../stores/authStore';
import { useUIStore } from '../../stores/uiStore';
import { MobileShell, mobileScreenMap } from './MobileShell';

beforeEach(() => {
  __resetHomeInstanceInfoForTests();
  vi.spyOn(api.instance, 'info').mockReturnValue(new Promise<InstanceInfoResponse>(() => {}));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  __resetHomeInstanceInfoForTests();
  useAuthStore.setState({ user: null });
  useUIStore.setState({ mobileScreen: 'spaces', mobileStack: [] });
});

it('opens notification settings from the gear on the You tab', async () => {
  useAuthStore.setState({ user: {
    id: 'user-self',
    username: 'me',
    displayName: 'Me',
    avatar: null,
    banner: null,
    accentColor: null,
    avatarColor: null,
    bio: null,
    status: 'online',
    customStatus: null,
    isAdmin: false,
    createdAt: 0,
    homeInstance: null,
    homeUserId: null,
    replicatedInstances: [],
  } });
  useUIStore.setState({ mobileScreen: 'dms', mobileStack: [] });
  render(<MemoryRouter initialEntries={['/channels/@me']}><MobileShell /></MemoryRouter>);

  fireEvent.click(screen.getByRole('button', { name: 'You' }));
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
  fireEvent.click(screen.getByRole('button', { name: 'Notifications' }));

  expect(await screen.findByRole('switch', { name: 'Show notifications' })).toBeVisible();
});

describe('MobileShell: shell height', () => {
  it('sizes the shell to the dynamic viewport in Safari browser', () => {
    // jsdom has no visualViewport, so the keyboard-open branch never fires
    // and the shell falls back to the closed-keyboard height. In Safari
    // browser `100lvh` would extend the shell under the URL bar and bottom
    // toolbar, hiding the bottom nav; `100dvh` fits the visible region.
    const { container } = render(<MemoryRouter initialEntries={['/channels/@me']}><MobileShell /></MemoryRouter>);
    expect(container.firstElementChild).toHaveStyle({ height: 'calc(100*var(--app-dvh))' });
  });

  it('fits the standalone app window and reserves the top safe area', () => {
    // jsdom has no matchMedia; install a standalone-matching stub.
    vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({
      matches: true,
      media: '(display-mode: standalone)',
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    const { container } = render(<MemoryRouter initialEntries={['/channels/@me']}><MobileShell /></MemoryRouter>);
    expect(container.firstElementChild).toHaveClass('box-border');
    expect(container.firstElementChild).toHaveStyle({ height: '100%', paddingTop: 'var(--safe-top)' });
  });

  it.each([
    [true, 797, 'max(0px, var(--safe-bottom) - min(var(--safe-top), 47px))'],
    [true, 844, 'var(--safe-bottom)'],
    [false, 797, 'var(--safe-bottom)'],
  ])('accounts for the iPhone app window (standalone: %s, height: %i)', (standalone, height, paddingBottom) => {
    vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({ matches: standalone }));
    vi.stubGlobal('screen', { height: 844 });
    vi.stubGlobal('innerHeight', height);
    vi.stubGlobal('innerWidth', 390);
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('iPhone');

    render(<MemoryRouter initialEntries={['/channels/@me']}><MobileShell /></MemoryRouter>);

    expect(screen.getByRole('navigation')).toHaveStyle({ paddingBottom });
  });
});

describe('MobileShell: backspace screen', () => {
  it('renders the PeerVox page under the mobile header, without the page top bar', () => {
    const renderScreen = mobileScreenMap['peervox'];
    expect(renderScreen).toBeDefined();

    render(<MemoryRouter>{renderScreen?.()}</MemoryRouter>);

    const headings = screen.getAllByRole('heading', { level: 1, name: 'PeerVox' });
    // The mobile header's title, then the page's own heading.
    expect(headings).toHaveLength(2);
    expect(headings[0]?.closest('header')?.querySelector('button')).not.toBeNull();
    expect(screen.getByText('Open-source chat you can host yourself.')).toBeInTheDocument();
    // The page's top bar is the only place the member-list toggle lives.
    expect(screen.queryByRole('button', { name: 'Toggle Member List' })).toBeNull();
  });

  it('gives the page only the height the header leaves', () => {
    render(<MemoryRouter>{mobileScreenMap['peervox']?.()}</MemoryRouter>);

    // jsdom does no layout, so this pins the structure: the page's root is
    // `h-full`, and only a `flex-1 min-h-0` parent keeps that from resolving
    // to the whole screen and pushing the page's end under the stack's clip.
    const pageHeading = screen.getAllByRole('heading', { level: 1, name: 'PeerVox' })[1];
    const pageRoot = pageHeading?.closest('.bg-surface-chat');
    expect(pageRoot).not.toBeNull();
    expect(pageRoot?.parentElement).toHaveClass('flex-1', 'min-h-0', 'flex', 'flex-col');
  });
});
