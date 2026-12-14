import React, { useEffect, useState } from 'react';
import { Sparkles, X } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import type {
  CareTask,
  Plant,
  PlantCareProfile,
  PlantHealthEntry,
  PlantScanRecord,
  SupportedLanguage,
} from '../types';
import { PlantAssistantView } from './PlantAssistantView';

interface PlantHelperDrawerProps {
  open: boolean;
  onClose: () => void;
  language: SupportedLanguage;
  plants: Plant[];
  careProfiles: Record<string, PlantCareProfile>;
  tasks: CareTask[];
  healthHistory: PlantHealthEntry[];
  plantScans: PlantScanRecord[];
  onNavigateVoiceIntent: (target: 'plants' | 'planner' | 'identify') => void;
}

export const PlantHelperDrawer: React.FC<PlantHelperDrawerProps> = ({
  open,
  onClose,
  language,
  plants,
  careProfiles,
  tasks,
  healthHistory,
  plantScans,
  onNavigateVoiceIntent,
}) => {
  const isHi = language === 'hi';
  const reduceMotion = useReducedMotion();
  const [isMobileViewport, setIsMobileViewport] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 639px)').matches
      : false,
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(max-width: 639px)');
    const sync = () => setIsMobileViewport(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-stretch sm:justify-end"
          role="dialog"
          aria-modal="true"
          aria-label={isHi ? 'पौधा सहायक' : 'Plant Helper'}
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 bg-black/45 backdrop-blur-xs"
          />

          <motion.div
            initial={
              reduceMotion
                ? { opacity: 0 }
                : isMobileViewport
                ? { y: '100%' }
                : { x: '100%' }
            }
            animate={
              reduceMotion ? { opacity: 1 } : isMobileViewport ? { y: 0 } : { x: 0 }
            }
            exit={
              reduceMotion
                ? { opacity: 0 }
                : isMobileViewport
                ? { y: '100%' }
                : { x: '100%' }
            }
            transition={{ type: 'spring', stiffness: 320, damping: 32 }}
            className="relative z-10 w-full sm:max-w-2xl max-h-[90dvh] sm:max-h-none sm:h-full rounded-t-3xl sm:rounded-none bg-[#F7F3E8] dark:bg-[#111714] sm:border-s border-t sm:border-t-0 border-[#E4DDD0] dark:border-[#2A3830] shadow-2xl flex flex-col overflow-hidden pb-safe"
          >
            {/* Mobile Bottom Sheet Grab Handle */}
            <div className="sm:hidden bg-[#123524] pt-2.5 pb-1 flex justify-center shrink-0">
              <span aria-hidden="true" className="w-10 h-1.5 rounded-full bg-[#F7F3E8]/35" />
            </div>

            <div className="px-4 sm:px-5 py-3 border-b border-[#E4DDD0] dark:border-[#2A3830] bg-[#123524] text-[#F7F3E8] flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <Sparkles className="w-4 h-4 text-[#F9E8B2] shrink-0" />
                <span className="font-display text-sm sm:text-base font-semibold truncate">
                  {isHi ? 'पौधा सहायक · बगीचे की याददाश्त + वेब' : 'Plant Helper · Garden Memory & Web'}
                </span>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label={isHi ? 'बंद करें' : 'Close'}
                className="rounded-xl p-1.5 text-[#F7F3E8]/85 hover:text-white hover:bg-white/10 min-h-[44px] min-w-[44px] flex items-center justify-center shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F9E8B2]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-3.5 sm:p-5">
              <PlantAssistantView
                language={language}
                plants={plants}
                careProfiles={careProfiles}
                tasks={tasks}
                healthHistory={healthHistory}
                plantScans={plantScans}
                onNavigateVoiceIntent={(target) => {
                  onClose();
                  onNavigateVoiceIntent(target);
                }}
              />
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
