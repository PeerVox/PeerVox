import React from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '../../i18n';
import { useUIStore } from '../../stores/uiStore';
import { useVoiceStore } from '../../stores/voiceStore';
import { useMobileRouteSync } from '../../hooks/useMobileRouteSync';
import { MobileScreenStack } from './MobileScreenStack';
import { MobileBottomNav } from './MobileBottomNav';
import { useSwipeGesture } from '../../hooks/useSwipeGesture';
import { useVisualViewportInset } from '../../hooks/useVisualViewportInset';
import { isStandalonePWA } from '../../platform/standalone';
import { layoutPixels } from '../../platform/interfaceScale';

import { MobileSpacesScreen } from './MobileSpacesScreen';
import { MobileDmsScreen } from './MobileDmsScreen';
import { MobileYouScreen } from './MobileYouScreen';
import { MobileChatScreen } from './MobileChatScreen';
import { MobileSettingsScreen } from './MobileSettingsScreen';
import { MobileInstancePanel } from './MobileInstancePanel';
import { MobileScreenHeader } from './MobileScreenHeader';
import { TransferIndicator } from './TransferIndicator';
import { MobileVoiceMiniBar } from './MobileVoiceMiniBar';
import { MobileVoiceFullScreen } from './MobileVoiceFullScreen';
import { MobileMembersScreen } from './MobileMembersScreen';
import { MobileGroupDmInfo } from './MobileGroupDmInfo';
import { FriendsPage } from '../chat/FriendsPage';
import { ProjectHubPage } from '../projectHub/ProjectHubPage';
import type { ProjectLinks } from '../../utils/projectLinks';
import { ExplorePage } from '../chat/ExplorePage';
import {
  GeneralPanel,
  UpdatesPanel,
  RegistrationPanel,
  FederationPanel,
  StreamingPanel,
  StoragePanel,
  UsersPanel,
  SettingsPanelSuspense,
} from '../modals/lazySettingsPanels';

/**
 * Wrapper for the Federation sub-panel that forwards FederationPanel's
 * approval-count callback into the shared uiStore slot read by
 * MobileInstancePanel — this keeps the badge live while the admin is inside
 * the panel approving/denying requests.
 */
function MobileFederationPanelWrapper() {
  const { t } = useTranslation('settings');
  const setApprovalCount = useUIStore((s) => s.setFederationApprovalCount);
  return (
    <div className="flex flex-col h-full bg-surface-base">
      <MobileScreenHeader title={t('instance.tabs.federation')} rightActions={<TransferIndicator />} />
      <div className="flex-1 overflow-y-auto p-4">
        <SettingsPanelSuspense><FederationPanel onApprovalCountChange={setApprovalCount} /></SettingsPanelSuspense>
      </div>
    </div>
  );
}

/**
 * The PeerVox page as a pushed screen: the screen header in place of the
 * page's own top bar. `links` defaults to the real constant, as on the page;
 * the design workbench passes filled-in values.
 */
export function MobileProjectHubScreen({ links }: { links?: ProjectLinks }) {
  const { t } = useTranslation('project');
  return (
    <div className="flex flex-col h-full bg-surface-base">
      <MobileScreenHeader title={t('nav.label')} />
      {/* min-h-0 lets this fill only what the header leaves: the page's root
          is h-full, which as a direct flex item would floor its height at the
          whole screen and push its last 48px under the stack's clip. */}
      <div className="flex-1 min-h-0 flex flex-col"><ProjectHubPage links={links} showTopBar={false} /></div>
    </div>
  );
}

export const mobileScreenMap: Readonly<Record<string, (params?: Record<string, string>) => React.ReactNode>> = {
  'channel-chat': (params) => <MobileChatScreen params={params} />,
  'friends': () => <FriendsPage mobile />,
  'settings': () => <MobileSettingsScreen />,
  'settings-account': () => <MobileSettingsScreen initialPanel="account" />,
  'settings-appearance': () => <MobileSettingsScreen initialPanel="appearance" />,
  'settings-voice': () => <MobileSettingsScreen initialPanel="voice" />,
  'settings-notifications': () => <MobileSettingsScreen initialPanel="notifications" />,
  'settings-privacy': () => <MobileSettingsScreen initialPanel="privacy" />,
  'settings-connections': () => <MobileSettingsScreen initialPanel="connections" />,
  'settings-keybinds': () => <MobileSettingsScreen initialPanel="keybinds" />,
  'settings-desktop': () => <MobileSettingsScreen initialPanel="desktop" />,
  'settings-instance': () => <MobileInstancePanel />,
  'settings-instance-general': () => (
    <div className="flex flex-col h-full bg-surface-base">
      <MobileScreenHeader title={i18n.t('settings:instance.tabs.general')} rightActions={<TransferIndicator />} />
      <div className="flex-1 overflow-y-auto p-4"><SettingsPanelSuspense><GeneralPanel /></SettingsPanelSuspense></div>
    </div>
  ),
  'settings-instance-registration': () => (
    <div className="flex flex-col h-full bg-surface-base">
      <MobileScreenHeader title={i18n.t('settings:instance.tabs.registration')} rightActions={<TransferIndicator />} />
      <div className="flex-1 overflow-y-auto p-4"><SettingsPanelSuspense><RegistrationPanel /></SettingsPanelSuspense></div>
    </div>
  ),
  'settings-instance-federation': () => <MobileFederationPanelWrapper />,
  'settings-instance-streaming': () => (
    <div className="flex flex-col h-full bg-surface-base">
      <MobileScreenHeader title={i18n.t('settings:instance.tabs.streaming')} rightActions={<TransferIndicator />} />
      <div className="flex-1 overflow-y-auto p-4"><SettingsPanelSuspense><StreamingPanel /></SettingsPanelSuspense></div>
    </div>
  ),
  'settings-instance-storage': () => (
    <div className="flex flex-col h-full bg-surface-base">
      <MobileScreenHeader title={i18n.t('settings:instance.tabs.storage')} rightActions={<TransferIndicator />} />
      <div className="flex-1 overflow-y-auto p-4"><SettingsPanelSuspense><StoragePanel /></SettingsPanelSuspense></div>
    </div>
  ),
  'settings-instance-updates': () => (
    <div className="flex flex-col h-full bg-surface-base">
      <MobileScreenHeader title={i18n.t('settings:instance.tabs.updates')} rightActions={<TransferIndicator />} />
      <div className="flex-1 overflow-y-auto p-4"><SettingsPanelSuspense><UpdatesPanel /></SettingsPanelSuspense></div>
    </div>
  ),
  'settings-instance-users': () => (
    <div className="flex flex-col h-full bg-surface-base">
      <MobileScreenHeader title={i18n.t('settings:instance.tabs.users')} rightActions={<TransferIndicator />} />
      <div className="flex-1 overflow-y-auto p-4"><SettingsPanelSuspense><UsersPanel /></SettingsPanelSuspense></div>
    </div>
  ),
  'members': (params) => <MobileMembersScreen params={params} />,
  'group-dm-info': (params) => <MobileGroupDmInfo params={params} />,
  'voice-full': () => <MobileVoiceFullScreen />,
  'explore': () => <ExplorePage mobile />,
  'peervox': () => <MobileProjectHubScreen />,
};

export function MobileShell() {
  const mobileScreen = useUIStore((s) => s.mobileScreen);
  const popMobileScreen = useUIStore((s) => s.popMobileScreen);
  const mobileStack = useUIStore((s) => s.mobileStack);
  const currentVoiceChannelId = useVoiceStore((s) => s.currentVoiceChannelId);
  const activeDmCall = useVoiceStore((s) => s.activeDmCall);
  useMobileRouteSync();

  useSwipeGesture({
    onSwipeRight: popMobileScreen,
    enabled: mobileStack.length > 0,
  });

  const rootScreens: Record<string, React.ReactNode> = {
    spaces: <MobileSpacesScreen />, // i18n-check: allow-literal (object keys, not JSX text)
    dms: <MobileDmsScreen />, // i18n-check: allow-literal (object keys, not JSX text)
    you: <MobileYouScreen />,
  };

  // The keyboard branch keeps the composer flush with the visual viewport.
  // A standalone app fills #root, which tracks the space WebKit gives the
  // page even when the large viewport extends past the app window. In a tab,
  // the dynamic viewport accounts for the browser toolbars.
  const { keyboardOpen, textInputFocused, height: vvHeight } = useVisualViewportInset();
  const standalone = isStandalonePWA();
  const shellHeight = keyboardOpen && vvHeight !== null
    ? `${vvHeight}px`
    : standalone ? '100%' : 'calc(100*var(--app-dvh))';

  let tabBottomInset = 'var(--safe-bottom)';
  if (standalone && /iPhone/.test(navigator.userAgent) && !textInputFocused && window.innerHeight > window.innerWidth) {
    const layoutHeight = layoutPixels(window.innerHeight);
    const viewportHeight = window.visualViewport?.scale === 1 && vvHeight !== null
      ? Math.min(layoutHeight, vvHeight)
      : layoutHeight;
    const missingHeight = layoutPixels(window.screen.height) - viewportHeight;
    if (missingHeight > 1) {
      // Older iOS Home Screen installs can lose the status-bar height below
      // the viewport while still reporting both insets. Credit that space
      // toward the tab bar's bottom inset, capped at the reported top inset.
      // With a native status bar and a zero top inset, this credits nothing.
      tabBottomInset = `max(0px, var(--safe-bottom) - min(var(--safe-top), ${missingHeight}px))`;
    }
  }

  return (
    <div className="flex flex-col box-border" style={{ height: shellHeight, paddingTop: 'var(--safe-top)' }}>
      <MobileScreenStack
        rootScreen={rootScreens[mobileScreen]}
        screenMap={mobileScreenMap}
      />

      {/* Voice mini-bar: shown in a voice channel or a DM call */}
      {(currentVoiceChannelId || activeDmCall) && <MobileVoiceMiniBar />}

      {/* Bottom nav — MobileBottomNav hides itself when stack is non-empty */}
      <MobileBottomNav bottomInset={tabBottomInset} />
    </div>
  );
}
