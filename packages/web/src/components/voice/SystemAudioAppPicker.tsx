import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useVoiceStore } from '../../stores/voiceStore';
import { listSystemAudioApps } from '../../utils/systemAudioSource';

/**
 * The apps playing sound right now, for the "Selected apps" audio source.
 * Only the desktop app on Linux/PipeWire can tell apps apart; elsewhere the
 * list is null and the picker says so instead of offering a choice that
 * would not be honoured. The list refreshes every few seconds while the
 * picker is open (and on demand via the refresh button), so an app that
 * starts playing appears without reopening the picker. Picks are kept by
 * match, so a refresh never drops a selection — an app that stops playing
 * keeps its row until the next refresh.
 */
const REFRESH_INTERVAL_MS = 2000;

export function SystemAudioAppPicker() {
  const { t } = useTranslation(['voice']);
  const config = useVoiceStore((s) => s.screenShareConfig);
  const setConfig = useVoiceStore((s) => s.setScreenShareConfig);
  const [apps, setApps] = useState<SystemAudioApp[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const requestId = useRef(0);

  const refresh = useCallback(async () => {
    const id = ++requestId.current;
    setRefreshing(true);
    const list = await listSystemAudioApps();
    if (id !== requestId.current) return;
    setApps(list);
    setLoading(false);
    setRefreshing(false);
  }, []);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), REFRESH_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [refresh]);

  if (loading) {
    return <div className="text-[12px] text-txt-tertiary">{t('voice:streamSettings.audioAppsLoading')}</div>;
  }
  if (apps === null) {
    return <div className="text-[12px] text-txt-tertiary">{t('voice:streamSettings.audioAppsUnavailable')}</div>;
  }

  const isSelected = (app: SystemAudioApp) =>
    config.audioApps.some((picked) => JSON.stringify(picked.match) === JSON.stringify(app.match));
  const toggle = (app: SystemAudioApp) => {
    setConfig({
      audioApps: isSelected(app)
        ? config.audioApps.filter((picked) => JSON.stringify(picked.match) !== JSON.stringify(app.match))
        : [...config.audioApps, app],
    });
  };

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between">
        <span className="text-[12px] text-txt-tertiary">
          {apps.length === 0 ? t('voice:streamSettings.audioAppsEmpty') : t('voice:streamSettings.audioAppsPlaying')}
        </span>
        <button
          type="button"
          onClick={() => void refresh()}
          disabled={refreshing}
          aria-label={t('voice:streamSettings.audioAppsRefresh')}
          title={t('voice:streamSettings.audioAppsRefresh')}
          className="flex-shrink-0 p-1 rounded-full text-txt-tertiary hover:text-txt-secondary hover:bg-interactive-hover transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-default"
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            className={refreshing ? 'animate-spin' : undefined}
          >
            <path d="M21 12a9 9 0 1 1-2.64-6.36" />
            <path d="M21 3v6h-6" />
          </svg>
        </button>
      </div>
      {apps.map((app) => {
        const selected = isSelected(app);
        return (
          <button
            key={JSON.stringify(app.match)}
            onClick={() => toggle(app)}
            aria-pressed={selected}
            className={`flex items-center gap-2.5 px-2.5 py-1.5 rounded-full text-[13px] font-medium transition-colors cursor-pointer select-none text-left ${
              selected ? 'bg-accent-primary text-white' : 'bg-surface-elevated text-txt-secondary hover:bg-interactive-hover'
            }`}
          >
            <span
              aria-hidden="true"
              className={`flex-shrink-0 w-4 h-4 rounded-full border-2 flex items-center justify-center ${
                selected ? 'border-white bg-white/20' : 'border-txt-tertiary'
              }`}
            >
              {selected && (
                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" aria-hidden="true">
                  <path d="M20 6L9 17l-5-5" />
                </svg>
              )}
            </span>
            {app.icon && (
              <img src={app.icon} alt="" aria-hidden="true" className="flex-shrink-0 w-5 h-5 rounded-[4px] object-contain" />
            )}
            <span className="truncate">{app.name}</span>
          </button>
        );
      })}
    </div>
  );
}
