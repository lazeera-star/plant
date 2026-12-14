import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';

interface MobileBottomSheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  maxWidthClass?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

/**
 * Responsive dialog that slides up as a thumb-friendly bottom sheet on mobile portrait screens
 * and centers cleanly on larger viewports. Portaled to document.body so transformed cards
 * (like 3D-flipped postage stamp cards) never clip or trap fixed overlays.
 */
export const MobileBottomSheet: React.FC<MobileBottomSheetProps> = ({
  open,
  onClose,
  title,
  subtitle,
  maxWidthClass = 'sm:max-w-lg',
  children,
  footer,
}) => {
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const content = (
    <AnimatePresence>
      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={title}
          onClick={(e) => {
            e.stopPropagation();
            onClose();
          }}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="fixed inset-0 bg-black/45 backdrop-blur-xs"
          />

          <motion.div
            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 40 }}
            animate={reduceMotion ? { opacity: 1 } : { opacity: 1, y: 0 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 36 }}
            transition={{ type: 'spring', stiffness: 360, damping: 32 }}
            onClick={(e) => e.stopPropagation()}
            className={`relative z-10 w-full ${maxWidthClass} rounded-t-3xl sm:rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#16201A] shadow-2xl flex flex-col max-h-[86dvh] overflow-hidden pb-safe`}
          >
            {/* Mobile drag handle */}
            <div className="sm:hidden pt-2.5 pb-1 flex justify-center shrink-0">
              <span
                aria-hidden="true"
                className="w-10 h-1.5 rounded-full bg-[#D3CDBB] dark:bg-[#2F3F36]"
              />
            </div>

            {/* Header */}
            <div className="px-4 sm:px-5 py-3 border-b border-[#E4DDD0] dark:border-[#2A3830] flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <h2 className="font-display text-base sm:text-lg font-semibold text-[#123524] dark:text-[#F3EFE6] truncate">
                  {title}
                </h2>
                {subtitle && (
                  <p className="text-xs text-[#526057] dark:text-[#9BB39E] truncate">{subtitle}</p>
                )}
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close"
                className="inline-flex items-center justify-center rounded-xl text-[#526057] dark:text-[#B9C5BD] hover:bg-[#E4EAD9]/60 dark:hover:bg-[#223028] min-h-[44px] min-w-[44px] shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Scrollable Body */}
            <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-4 space-y-3">{children}</div>

            {/* Optional Pinned Footer */}
            {footer && (
              <div className="px-4 sm:px-5 py-3 border-t border-[#E4DDD0] dark:border-[#2A3830] bg-white/80 dark:bg-[#111714]/80 shrink-0">
                {footer}
              </div>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );

  if (typeof document === 'undefined') {
    return content;
  }
  return createPortal(content, document.body);
};
