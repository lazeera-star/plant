import React, { useEffect, useState } from 'react';
import { Check, Edit3, MessageSquare, Phone, Send, ShieldCheck, Trash2, UserCheck } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  buildWhatsAppChecklistMessage,
  buildWhatsAppShareUrl,
  formatTaskTypeLabel,
  formatWhatsAppPhone,
  getLocalTodayYYYYMMDD,
  type SupabasePlantRow,
  type SupabaseProfileRow,
} from '../lib/supabase';

interface EmergencyCaretakerPanelProps {
  profileRow: SupabaseProfileRow | null;
  ownerName?: string;
  dueTodayPlants: SupabasePlantRow[];
  today?: string;
  onSaveCaretaker: (caretakerName: string, caretakerPhone: string) => Promise<unknown>;
  onRemoveCaretaker?: () => Promise<unknown>;
}

export const EmergencyCaretakerPanel: React.FC<EmergencyCaretakerPanelProps> = ({
  profileRow,
  ownerName = '',
  dueTodayPlants,
  today = getLocalTodayYYYYMMDD(),
  onSaveCaretaker,
  onRemoveCaretaker,
}) => {
  const { t } = useTranslation();
  const savedName = (profileRow?.caretaker_name || '').trim();
  const savedPhone = (profileRow?.caretaker_phone || '').trim();

  const [editing, setEditing] = useState(() => !savedPhone);
  const [nameInput, setNameInput] = useState(savedName);
  const [phoneInput, setPhoneInput] = useState(savedPhone);
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedToast, setSavedToast] = useState<string | null>(null);

  useEffect(() => {
    setNameInput(savedName);
    setPhoneInput(savedPhone);
    if (!savedPhone) {
      setEditing(true);
    }
  }, [savedName, savedPhone]);

  const formattedSavedDigits = formatWhatsAppPhone(savedPhone);
  const hasDueTasks = dueTodayPlants.length > 0;
  const checklistMessage = hasDueTasks
    ? buildWhatsAppChecklistMessage(savedName || 'Caretaker', dueTodayPlants, today, ownerName)
    : '';
  const waUrl =
    hasDueTasks && formattedSavedDigits
      ? buildWhatsAppShareUrl(savedPhone, checklistMessage)
      : null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSavedToast(null);

    const trimmedName = nameInput.trim();
    const trimmedPhone = phoneInput.trim();
    const digits = formatWhatsAppPhone(trimmedPhone);

    if (!trimmedName) {
      setError('Please enter your Emergency Caretaker name.');
      return;
    }
    if (!digits) {
      setError('Please enter a valid WhatsApp phone number including country code (10–15 digits).');
      return;
    }

    setSaving(true);
    try {
      await onSaveCaretaker(trimmedName, trimmedPhone);
      setEditing(false);
      setSavedToast('Emergency caretaker saved to Supabase.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update caretaker profile in Supabase.');
    } finally {
      setSaving(false);
    }
  };

  const handleRemove = async () => {
    if (!onRemoveCaretaker) return;
    setError(null);
    setSavedToast(null);
    setRemoving(true);
    try {
      await onRemoveCaretaker();
      setNameInput('');
      setPhoneInput('');
      setEditing(true);
      setSavedToast('Caretaker contact removed from Supabase.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove caretaker contact from Supabase.');
    } finally {
      setRemoving(false);
    }
  };

  return (
    <section
      aria-label="Emergency Caretaker WhatsApp Handoff"
      className="rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-5 sm:p-6 space-y-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-[#1F4E3D] dark:text-[#9BB39E]">
            <MessageSquare className="w-4 h-4 shrink-0" />
            <h2 className="font-display text-lg sm:text-xl font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
              {t('caretaker.title')}
            </h2>
          </div>
          <p className="text-xs text-[#526057] dark:text-[#B9C5BD]">
            Real due tasks from <span className="font-mono-tabular">public.plants</span> due on or before{' '}
            <span className="font-mono-tabular font-semibold">{today}</span>.
          </p>
        </div>

        {savedPhone && !editing && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setSavedToast(null);
                setError(null);
                setEditing(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3.5 py-2 text-xs font-semibold text-[#1D2923] dark:text-[#F3EFE6] hover:bg-[#F3EFE6] dark:hover:bg-[#223028] min-h-[40px]"
            >
              <Edit3 className="w-3.5 h-3.5" />
              <span>{t('caretaker.changeNumber')}</span>
            </button>
            {onRemoveCaretaker && (
              <button
                type="button"
                disabled={removing}
                onClick={() => void handleRemove()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#C26A4A]/40 bg-[#FDF2EE]/70 dark:bg-[#3A211A]/60 px-3.5 py-2 text-xs font-semibold text-[#C26A4A] hover:bg-[#FDF2EE] min-h-[40px] disabled:opacity-60"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{removing ? t('common.loading') : t('caretaker.removeNumber')}</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Caretaker Profile Display or Edit Form */}
      {editing ? (
        <form onSubmit={(e) => void handleSave(e)} className="rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] p-4 space-y-3">
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#526057] dark:text-[#B9C5BD] mb-1">
                {t('caretaker.nameLabel')}
              </label>
              <input
                type="text"
                required
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                placeholder="e.g. Ananya (Neighbor)"
                className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] px-3.5 py-2.5 text-sm text-[#1D2923] dark:text-[#F3EFE6] min-h-[42px]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#526057] dark:text-[#B9C5BD] mb-1">
                {t('caretaker.phoneLabel')}
              </label>
              <input
                type="tel"
                required
                value={phoneInput}
                onChange={(e) => setPhoneInput(e.target.value)}
                placeholder="+919876543210"
                className="w-full font-mono-tabular rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] px-3.5 py-2.5 text-sm text-[#1D2923] dark:text-[#F3EFE6] min-h-[42px]"
              />
            </div>
          </div>

          {error && (
            <p className="text-xs font-medium text-[#C26A4A]">{error}</p>
          )}
          {savedToast && (
            <p className="text-xs font-medium text-[#1F4E3D] dark:text-[#9BB39E]">{savedToast}</p>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1F4E3D] px-4 py-2.5 text-xs font-semibold text-[#FAF8F3] hover:bg-[#173B2E] disabled:opacity-60 min-h-[40px]"
            >
              <Check className="w-3.5 h-3.5" />
              <span>{saving ? t('common.loading') : t('caretaker.saveDetails')}</span>
            </button>

            {savedPhone && (
              <button
                type="button"
                onClick={() => {
                  setNameInput(savedName);
                  setPhoneInput(savedPhone);
                  setError(null);
                  setEditing(false);
                }}
                className="rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] px-3.5 py-2 text-xs font-medium text-[#526057] dark:text-[#B9C5BD] min-h-[40px]"
              >
                {t('common.cancel')}
              </button>
            )}
          </div>
        </form>
      ) : (
        <div className="rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-4 text-xs">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
              <UserCheck className="w-4 h-4 text-[#1F4E3D] dark:text-[#9BB39E]" />
              <span>{savedName || 'Emergency Caretaker'}</span>
            </span>
            <span className="inline-flex items-center gap-1.5 font-mono-tabular text-[#526057] dark:text-[#B9C5BD]">
              <Phone className="w-3.5 h-3.5" />
              <span>{savedPhone}</span>
            </span>
          </div>
          {savedToast && (
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#1F4E3D] dark:text-[#9BB39E]">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>{savedToast}</span>
            </span>
          )}
        </div>
      )}

      {/* Read-Only Checklist of Real Due Tasks */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
            {t('caretaker.dueChecklistTitle')} ({dueTodayPlants.length})
          </span>
          <span className="text-[11px] text-[#526057] dark:text-[#9BB39E]">
            {t('caretaker.readOnlyNote')}
          </span>
        </div>

        {!hasDueTasks ? (
          <div className="rounded-xl border border-dashed border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] p-4 text-center text-xs font-medium text-[#526057] dark:text-[#B9C5BD]">
            {t('caretaker.noTasksDue')}
          </div>
        ) : (
          <div
            aria-readonly="true"
            className="rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] divide-y divide-[#E4DDD0]/70 dark:divide-[#2A3830]/70"
          >
            {dueTodayPlants.map((plant) => (
              <div
                key={plant.id}
                className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    aria-hidden="true"
                    className="w-4 h-4 rounded-sm border border-[#1F4E3D]/50 dark:border-[#9BB39E]/50 inline-block shrink-0"
                  />
                  <span className="font-semibold text-[#1D2923] dark:text-[#F3EFE6] truncate">
                    {plant.name}
                  </span>
                  <span className="text-[#526057] dark:text-[#9BB39E] shrink-0">
                    — {formatTaskTypeLabel(plant.task_type)}
                  </span>
                </div>
                <span className="font-mono-tabular text-[11px] text-[#526057] dark:text-[#B9C5BD] shrink-0">
                  Due {plant.next_due_date}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Send Button / Disabled State */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {waUrl ? (
          <a
            href={waUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#1F4E3D] px-5 py-3 text-xs font-semibold text-[#FAF8F3] hover:bg-[#173B2E] transition-colors min-h-[44px]"
          >
            <Send className="w-4 h-4 shrink-0" />
            <span>{t('caretaker.sendWhatsApp')}</span>
          </a>
        ) : (
          <button
            type="button"
            disabled
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#E4DDD0] dark:bg-[#2A3830] px-5 py-3 text-xs font-semibold text-[#6B7A71] dark:text-[#9BB39E] cursor-not-allowed min-h-[44px]"
          >
            <Send className="w-4 h-4 shrink-0" />
            <span>{!hasDueTasks ? t('caretaker.noTasksDue') : t('caretaker.sendWhatsApp')}</span>
          </button>
        )}

        {hasDueTasks && !formattedSavedDigits && (
          <p className="text-xs text-[#C26A4A]">
            {t('caretaker.needValidNumber')}
          </p>
        )}
      </div>
    </section>
  );
};

