import React, { useState } from 'react';
import { CheckCircle2, Download, RefreshCw, WifiOff } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWA';
import { formatDateTime12h } from '../lib/timeFormat';
import type { OfflineSyncState } from '../types';

export const PWAInstallButton: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  const { t } = useTranslation();
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#1F4E3D]/30 dark:border-[#9BB39E]/30 bg-[#EBF0EA] dark:bg-[#223028] px-3.5 py-2 text-xs font-semibold text-[#1F4E3D] dark:text-[#D9E5DC] hover:bg-[#DDE6DC] dark:hover:bg-[#2B3B32] transition-colors whitespace-nowrap shrink-0 min-h-[40px]"
      >
        <Download className="w-4 h-4 shrink-0" />
        {!compact && <span>{t('settings.installApp')}</span>}
        {compact && <span>Install</span>}
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] px-3 py-2 text-xs font-medium text-[#1D2923] dark:text-[#F3EFE6] hover:bg-[#F3EFE6] dark:hover:bg-[#223028] transition-colors whitespace-nowrap shrink-0 min-h-[40px]"
        >
          <Download className="w-4 h-4 shrink-0" />
          <span>{compact ? 'iOS' : t('settings.installApp')}</span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
            <div className="w-full max-w-sm rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#1A231E] p-6 space-y-3">
              <h3 className="font-display text-lg font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                Install PLANTIFY on iPhone / iPad
              </h3>
              <p className="text-sm text-[#526057] dark:text-[#B9C5BD] leading-relaxed">
                1. Tap the <strong>Share</strong> button in Safari toolbar.
                <br />
                2. Scroll down and tap <strong>Add to Home Screen</strong>.
              </p>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="w-full rounded-xl bg-[#1F4E3D] py-2.5 text-sm font-medium text-[#FAF8F3]"
              >
                {t('common.close')}
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};

function formatCompactTime(iso: string | null): string {
  if (!iso) return 'Not synced';
  return formatDateTime12h(iso, 'en', 'Synced');
}

export const OfflineSyncStatusBadge: React.FC<{
  syncState?: OfflineSyncState;
  onSyncNow?: () => Promise<unknown>;
  onOpenSettings?: () => void;
}> = ({ syncState, onSyncNow, onOpenSettings }) => {
  const hookOnline = useOnlineStatus();
  const isOnline = syncState ? syncState.isOnline && hookOnline : hookOnline;
  const pending = (syncState?.pendingCount || 0) + (syncState?.failedCount || 0);
  const syncing = Boolean(syncState?.syncing);

  if (!isOnline) {
    return (
      <button
        type="button"
        onClick={onOpenSettings}
        className="inline-flex items-center gap-1.5 rounded-xl border border-[#C26A4A]/50 bg-[#FDF2EE] dark:bg-[#3A211A] px-2.5 py-1.5 text-[11px] font-semibold text-[#C26A4A] min-h-[36px] whitespace-nowrap"
      >
        <WifiOff className="w-3.5 h-3.5 shrink-0" />
        <span>Offline{pending > 0 ? ` · ${pending} queued` : ''}</span>
      </button>
    );
  }

  if (syncing || pending > 0) {
    return (
      <button
        type="button"
        disabled={syncing}
        onClick={() => void onSyncNow?.()}
        className="inline-flex items-center gap-1.5 rounded-xl border border-[#1F4E3D]/30 dark:border-[#9BB39E]/30 bg-[#EBF0EA] dark:bg-[#223028] px-2.5 py-1.5 text-[11px] font-semibold text-[#1F4E3D] dark:text-[#D9E5DC] min-h-[36px] whitespace-nowrap"
      >
        <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${syncing ? 'animate-spin' : ''}`} />
        <span>{syncing ? 'Syncing...' : `Sync ${pending} queued`}</span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={onOpenSettings}
      title={
        syncState?.lastSyncedAt
          ? `Last synced: ${formatDateTime12h(syncState.lastSyncedAt, 'en', 'Synced')}`
          : 'Offline mirror active'
      }
      className="hidden sm:inline-flex items-center gap-1.5 rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] px-2.5 py-1.5 text-[11px] font-medium text-[#526057] dark:text-[#B9C5BD] min-h-[36px] whitespace-nowrap"
    >
      <CheckCircle2 className="w-3.5 h-3.5 text-[#1F4E3D] dark:text-[#9BB39E] shrink-0" />
      <span className="font-mono-tabular">Synced {formatCompactTime(syncState?.lastSyncedAt || null)}</span>
    </button>
  );
};

export const OfflineIndicator: React.FC<{
  syncState?: OfflineSyncState;
  onSyncNow?: () => Promise<unknown>;
}> = ({ syncState, onSyncNow }) => {
  const { t } = useTranslation();
  const hookOnline = useOnlineStatus();
  const isOnline = syncState ? syncState.isOnline && hookOnline : hookOnline;
  const pending = (syncState?.pendingCount || 0) + (syncState?.failedCount || 0);

  if (isOnline && pending === 0) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="offline-indicator"
      className={`fixed offline-above-nav lg:bottom-4 left-3 right-3 sm:left-4 sm:right-auto max-w-[calc(100vw-1.5rem)] sm:max-w-sm z-40 flex items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-xs font-medium shadow-md ${
        isOnline
          ? 'bg-[#1F4E3D] text-[#FAF8F3]'
          : 'bg-[#C26A4A] text-white'
      }`}
    >
      {isOnline ? (
        <RefreshCw className={`w-4 h-4 shrink-0 ${syncState?.syncing ? 'animate-spin' : ''}`} />
      ) : (
        <WifiOff className="w-4 h-4 shrink-0" />
      )}
      <div className="space-y-0.5">
        <div>
          {isOnline
            ? `Syncing ${pending} offline change${pending === 1 ? '' : 's'}...`
            : `${t('settings.offlineBanner')}${pending > 0 ? ` (${pending} queued)` : ''}`}
        </div>
        {syncState?.lastSyncedAt && (
          <div className="text-[10px] opacity-90 font-mono-tabular">
            Last synced {formatCompactTime(syncState.lastSyncedAt)}
          </div>
        )}
      </div>
      {isOnline && onSyncNow && !syncState?.syncing && (
        <button
          type="button"
          onClick={() => void onSyncNow()}
          className="rounded-lg bg-white/20 px-2 py-1 text-[11px] font-semibold hover:bg-white/30"
        >
          Sync
        </button>
      )}
    </div>
  );
};

