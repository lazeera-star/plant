import React from 'react';
import { AlertCircle, Bell, CheckCircle2, RotateCcw, Sparkles, X } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useOnlineStatus } from '../hooks/usePWA';
import type { SupportedLanguage } from '../types';

export interface WaterToastPayload {
  id: number;
  kind?: 'water' | 'task' | 'schedule' | 'victory' | 'notification' | 'error';
  plantName: string;
  coinsAwarded?: number;
  completedCardNow?: boolean;
  message?: string;
  subMessage?: string;
  canUndo?: boolean;
  undoing?: boolean;
}

interface WaterUndoToastProps {
  toast: WaterToastPayload | null;
  language: SupportedLanguage;
  offsetAboveOffline?: boolean;
  onUndo: () => Promise<void> | void;
  onDismiss: () => void;
}

export const WaterUndoToast: React.FC<WaterUndoToastProps> = ({
  toast,
  language,
  offsetAboveOffline = false,
  onUndo,
  onDismiss,
}) => {
  const isHi = language === 'hi';
  const reduceMotion = useReducedMotion();
  const isOnline = useOnlineStatus();
  const stackAboveOffline = offsetAboveOffline || !isOnline;

  const isError = toast?.kind === 'error';
  const isVictory = toast?.kind === 'victory';
  const isNotification = toast?.kind === 'notification';

  return (
    <div
      aria-live="polite"
      aria-atomic="true"
      className={`pointer-events-none fixed inset-x-0 ${
        stackAboveOffline ? 'toast-above-offline lg:bottom-20' : 'toast-above-nav lg:bottom-6'
      } z-50 flex justify-center px-3 sm:px-4`}
    >
      <AnimatePresence>
        {toast && (
          <motion.div
            key={toast.id}
            role={isError ? 'alert' : 'status'}
            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 20, scale: 0.96 }}
            animate={reduceMotion ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 16, scale: 0.96 }}
            transition={{ type: 'spring', stiffness: 420, damping: 30 }}
            className={`pointer-events-auto flex flex-wrap items-center gap-2.5 sm:gap-3 rounded-2xl border px-3.5 py-2.5 sm:px-4 sm:py-3 shadow-lg max-w-md w-full sm:w-auto ${
              isError
                ? 'border-[#F4A088]/40 bg-[#7C2D12] text-[#FDF2EE]'
                : isVictory
                ? 'border-[#F9E8B2]/70 bg-[#123524] text-[#F7F3E8] ring-2 ring-[#F9E8B2]/50'
                : 'border-[#123524]/30 bg-[#123524] text-[#F7F3E8]'
            }`}
          >
            {isError ? (
              <AlertCircle className="w-5 h-5 text-[#FDE68A] shrink-0" aria-hidden="true" />
            ) : isVictory ? (
              <Sparkles className="w-5 h-5 text-[#F9E8B2] shrink-0" aria-hidden="true" />
            ) : isNotification ? (
              <Bell className="w-5 h-5 text-[#F9E8B2] shrink-0" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="w-5 h-5 text-[#F9E8B2] shrink-0" aria-hidden="true" />
            )}

            <div className="flex-1 min-w-[140px]">
              <p className="text-xs font-semibold">
                {toast.message
                  ? toast.message
                  : isHi
                  ? `${toast.plantName} को पानी दिया गया · +${toast.coinsAwarded ?? 0} कॉइन`
                  : `Watered ${toast.plantName} · +${toast.coinsAwarded ?? 0} coins`}
              </p>
              {toast.subMessage && (
                <p className="text-[11px] text-[#F9E8B2]">{toast.subMessage}</p>
              )}
              {!toast.subMessage && toast.completedCardNow && (
                <p className="text-[11px] text-[#F9E8B2]">
                  {isHi
                    ? '12 स्टैम्प कार्ड पूरा! +25 बोनस कॉइन शामिल।'
                    : '12-stamp Care Card complete! +25 bonus included.'}
                </p>
              )}
            </div>

            {toast.canUndo !== false && !isError && (
              <motion.button
                type="button"
                data-sound="none"
                whileTap={reduceMotion ? undefined : { scale: 0.95 }}
                disabled={toast.undoing}
                onClick={() => void onUndo()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#F9E8B2] px-3.5 py-2 text-xs font-bold text-[#123524] hover:bg-[#f4dd96] disabled:opacity-60 min-h-[48px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F9E8B2]"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>
                  {toast.undoing
                    ? isHi
                      ? 'वापस हो रहा है...'
                      : 'Undoing...'
                    : isHi
                    ? 'पूर्ववत करें'
                    : 'Undo'}
                </span>
              </motion.button>
            )}

            <button
              type="button"
              onClick={onDismiss}
              aria-label={isHi ? 'बंद करें' : 'Dismiss'}
              className="p-1.5 rounded-lg text-[#F7F3E8]/80 hover:text-[#F7F3E8] min-h-[48px] min-w-[48px] flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F9E8B2]"
            >
              <X className="w-4 h-4" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
