import React from 'react';
import { Award, X } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { getLevelTitle } from '../lib/gameEngine';
import type { SupportedLanguage } from '../types';

interface LevelUpModalProps {
  level: number | null;
  language: SupportedLanguage;
  onClose: () => void;
}

export const LevelUpModal: React.FC<LevelUpModalProps> = ({
  level,
  language,
  onClose,
}) => {
  const isHi = language === 'hi';
  const reduceMotion = useReducedMotion();

  return (
    <AnimatePresence>
      {level !== null && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label={isHi ? 'नया लेवल हासिल!' : 'Level up celebration'}
          data-testid="level-up-modal"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <motion.div
            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.92, y: 12 }}
            animate={reduceMotion ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.95, y: 8 }}
            transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
            className="relative w-full max-w-sm rounded-3xl border border-[#DED7C6] dark:border-[#2A3830] bg-[#F7F3E8] dark:bg-[#1A231E] p-6 text-center space-y-4 shadow-xl"
          >
            <button
              type="button"
              onClick={onClose}
              aria-label={isHi ? 'बंद करें' : 'Close'}
              className="absolute top-3 right-3 inline-flex items-center justify-center rounded-xl text-[#526057] dark:text-[#9BB39E] hover:bg-black/5 dark:hover:bg-white/10 min-h-[48px] min-w-[48px]"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="w-16 h-16 rounded-2xl bg-[#123524] text-[#F9E8B2] flex items-center justify-center mx-auto shadow-sm">
              <Award className="w-8 h-8" aria-hidden="true" />
            </div>

            <div className="space-y-1.5">
              <p className="text-xs font-mono-tabular font-semibold text-[#355342] dark:text-[#A9CBB2]">
                {isHi ? `लेवल ${level} अनलॉक` : `Level ${level} reached`}
              </p>
              <h2 className="font-display text-2xl font-bold text-[#123524] dark:text-[#F3EFE6]">
                {getLevelTitle(level, language)}
              </h2>
              <p className="text-sm text-[#526057] dark:text-[#B9C5BD] leading-relaxed">
                {isHi
                  ? 'आपकी नियमित और प्रेमभरी देखभाल से आपका बगीचा और भी खिल उठा है!'
                  : 'Your steady, thoughtful plant care is paying off — keep growing at your own pace.'}
              </p>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="w-full inline-flex items-center justify-center rounded-xl bg-[#123524] px-5 py-3 text-sm font-semibold text-[#F7F3E8] hover:bg-[#1B4A33] min-h-[48px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524]"
            >
              {isHi ? 'जारी रखें' : 'Keep growing'}
            </button>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
