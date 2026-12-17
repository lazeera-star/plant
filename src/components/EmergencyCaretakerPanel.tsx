import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Edit3,
  MessageSquare,
  Phone,
  RotateCcw,
  Send,
  ShieldCheck,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { play } from '../lib/sound';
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
  onCaretakerUpdateSent?: () => void;
}

function buildAllDoneWhatsAppMessage(
  caretakerName: string,
  today: string,
  ownerName: string,
  isHi: boolean,
): string {
  const recipient = caretakerName.trim() || (isHi ? 'केयरटेकर' : 'Caretaker');
  const cleanOwner = ownerName.trim();
  if (isHi) {
    return [
      `नमस्ते ${recipient}, आज (${today}) पौधों की सभी देखभाल पूरी हो गई है।`,
      ...(cleanOwner ? [`Owner: ${cleanOwner}`] : []),
      '',
      'आज कोई बकाया कार्य नहीं है — धन्यवाद!',
    ].join('\n');
  }
  return [
    `Hi ${recipient}, all plant care tasks for today (${today}) are done!`,
    ...(cleanOwner ? [`Owner: ${cleanOwner}`] : []),
    '',
    'No pending tasks remain today — thank you!',
  ].join('\n');
}

export const EmergencyCaretakerPanel: React.FC<EmergencyCaretakerPanelProps> = ({
  profileRow,
  ownerName = '',
  dueTodayPlants,
  today = getLocalTodayYYYYMMDD(),
  onSaveCaretaker,
  onRemoveCaretaker,
  onCaretakerUpdateSent,
}) => {
  const { t, i18n } = useTranslation();
  const isHi = (i18n.language || 'en').startsWith('hi');
  const savedName = (profileRow?.caretaker_name || '').trim();
  const savedPhone = (profileRow?.caretaker_phone || '').trim();

  const [editing, setEditing] = useState(() => !savedPhone);
  const [nameInput, setNameInput] = useState(savedName);
  const [phoneInput, setPhoneInput] = useState(savedPhone);
  const [caretakerConsent, setCaretakerConsent] = useState(false);
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedToast, setSavedToast] = useState<string | null>(null);

  const hasDueTasks = dueTodayPlants.length > 0;
  const defaultMessage = useMemo(
    () =>
      hasDueTasks
        ? buildWhatsAppChecklistMessage(savedName || 'Caretaker', dueTodayPlants, today, ownerName)
        : buildAllDoneWhatsAppMessage(savedName || 'Caretaker', today, ownerName, isHi),
    [dueTodayPlants, hasDueTasks, isHi, ownerName, savedName, today],
  );

  const [customMessage, setCustomMessage] = useState<string>(defaultMessage);
  const [messageDirty, setMessageDirty] = useState(false);

  useEffect(() => {
    setNameInput(savedName);
    setPhoneInput(savedPhone);
    if (!savedPhone) {
      setEditing(true);
    }
  }, [savedName, savedPhone]);

  useEffect(() => {
    if (!messageDirty) {
      setCustomMessage(defaultMessage);
    }
  }, [defaultMessage, messageDirty]);

  const activeMessage = messageDirty ? customMessage : defaultMessage;
  const formattedSavedDigits = formatWhatsAppPhone(savedPhone);
  const waUrl =
    formattedSavedDigits && activeMessage.trim()
      ? buildWhatsAppShareUrl(savedPhone, activeMessage)
      : null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSavedToast(null);

    const trimmedName = nameInput.trim();
    const trimmedPhone = phoneInput.trim();
    const digits = formatWhatsAppPhone(trimmedPhone);

    if (!trimmedName) {
      play('error');
      setError(
        isHi
          ? 'कृपया अपने आपातकालीन केयरटेकर का नाम दर्ज करें।'
          : 'Please enter your Emergency Caretaker name.',
      );
      return;
    }
    if (!digits) {
      play('error');
      setError(
        isHi
          ? 'कृपया देश कोड सहित मान्य WhatsApp नंबर दर्ज करें (10–15 अंक)।'
          : 'Please enter a valid WhatsApp phone number including country code (10–15 digits).',
      );
      return;
    }
    if (!caretakerConsent) {
      play('error');
      setError(
        isHi
          ? 'कृपया पुष्टि करें कि इस व्यक्ति का नंबर सहेजने और संदेश भेजने के लिए आपके पास उनकी अनुमति है।'
          : "Please confirm you have this person's permission before saving their phone number.",
      );
      return;
    }

    setSaving(true);
    try {
      await onSaveCaretaker(trimmedName, trimmedPhone);
      setEditing(false);
      play('taskDone');
      setSavedToast(
        isHi
          ? 'आपातकालीन केयरटेकर विवरण सहेजा गया।'
          : 'Emergency caretaker details saved.',
      );
    } catch (err) {
      play('error');
      setError(
        err instanceof Error
          ? err.message
          : isHi
          ? 'केयरटेकर विवरण सहेजा नहीं जा सका।'
          : 'Could not update caretaker details.',
      );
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
      play('undo');
      setSavedToast(
        isHi ? 'केयरटेकर संपर्क हटा दिया गया।' : 'Caretaker contact removed.',
      );
    } catch (err) {
      play('error');
      setError(
        err instanceof Error
          ? err.message
          : isHi
          ? 'केयरटेकर संपर्क हटाया नहीं जा सका।'
          : 'Could not remove caretaker contact.',
      );
    } finally {
      setRemoving(false);
    }
  };

  return (
    <section
      aria-label={isHi ? 'आपातकालीन केयरटेकर WhatsApp अपडेट' : 'Emergency Caretaker WhatsApp Update'}
      className="rounded-2xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-3.5 sm:p-6 space-y-3 sm:space-y-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-2.5 sm:gap-3">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2 text-[#123524] dark:text-[#9BB39E]">
            <MessageSquare className="w-4 h-4 shrink-0" />
            <h2 className="font-display text-lg sm:text-xl font-semibold text-[#123524] dark:text-[#F3EFE6]">
              {t('caretaker.title')}
            </h2>
          </div>
          <p className="text-xs text-[#526057] dark:text-[#B9C5BD]">
            {isHi
              ? `दिनांक ${today} के लिए आपके पौधों का अपडेट — मैन्युअल रूप से WhatsApp पर भेजें।`
              : `Manual WhatsApp update for ${today} — review or edit the message before sending.`}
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
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-[#F7F3E8] dark:bg-[#111714] px-3.5 py-2 text-xs font-semibold text-[#123524] dark:text-[#F3EFE6] hover:bg-[#E4EAD9] dark:hover:bg-[#223028] min-h-[48px]"
            >
              <Edit3 className="w-3.5 h-3.5" />
              <span>{t('caretaker.changeNumber')}</span>
            </button>
            {onRemoveCaretaker && (
              <button
                type="button"
                data-sound="none"
                disabled={removing}
                onClick={() => void handleRemove()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#C26A4A]/40 bg-[#FDF2EE]/70 dark:bg-[#3A211A]/60 px-3.5 py-2 text-xs font-semibold text-[#B34B2D] dark:text-[#F4A088] hover:bg-[#FDF2EE] min-h-[48px] disabled:opacity-60"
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
        <form
          onSubmit={(e) => void handleSave(e)}
          className="rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-[#F7F3E8] dark:bg-[#111714] p-4 space-y-3"
        >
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
                placeholder={isHi ? 'जैसे अनन्या (पड़ोसी)' : 'e.g. Ananya (Neighbor)'}
                className="w-full rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] px-3.5 py-2.5 text-sm text-[#1D2923] dark:text-[#F3EFE6] min-h-[48px]"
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
                className="w-full font-mono-tabular rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] px-3.5 py-2.5 text-sm text-[#1D2923] dark:text-[#F3EFE6] min-h-[48px]"
              />
            </div>
          </div>

          <label
            htmlFor="caretaker-consent-checkbox"
            className="flex items-start gap-3 rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-white/80 dark:bg-[#1A231E]/80 p-3 cursor-pointer min-h-[48px]"
          >
            <input
              id="caretaker-consent-checkbox"
              data-testid="caretaker-consent-checkbox"
              type="checkbox"
              checked={caretakerConsent}
              onChange={(e) => setCaretakerConsent(e.target.checked)}
              className="mt-0.5 h-5 w-5 rounded border-[#DED7C6] accent-[#123524] shrink-0"
            />
            <span className="text-xs text-[#526057] dark:text-[#B9C5BD] leading-relaxed">
              {isHi
                ? 'मैं पुष्टि करता/करती हूँ कि मेरे पास इस व्यक्ति की अनुमति है कि मैं उनका फ़ोन नंबर (तृतीय-पक्ष डेटा) सहेज सकूँ और उन्हें WhatsApp पर पौधों के अपडेट भेज सकूँ।'
                : "I confirm I have this person's permission to store their phone number (third-party data) and send them manual plant care updates on WhatsApp."}
            </span>
          </label>

          {error && <p className="text-xs font-medium text-[#B34B2D] dark:text-[#F4A088]">{error}</p>}
          {savedToast && (
            <p className="text-xs font-medium text-[#123524] dark:text-[#9BB39E]">{savedToast}</p>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              disabled={saving || !caretakerConsent}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#123524] px-4 py-2.5 text-xs font-semibold text-[#F7F3E8] hover:bg-[#1B4A33] disabled:opacity-60 min-h-[48px]"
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
                className="rounded-xl border border-[#DED7C6] dark:border-[#2A3830] px-4 py-2 text-xs font-semibold text-[#526057] dark:text-[#B9C5BD] min-h-[48px]"
              >
                {t('common.cancel')}
              </button>
            )}
          </div>
        </form>
      ) : (
        <div className="rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-[#F7F3E8] dark:bg-[#111714] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-4 text-xs">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[#123524] dark:text-[#F3EFE6]">
              <UserCheck className="w-4 h-4 text-[#123524] dark:text-[#9BB39E]" />
              <span>{savedName || (isHi ? 'आपातकालीन केयरटेकर' : 'Emergency Caretaker')}</span>
            </span>
            <span className="inline-flex items-center gap-1.5 font-mono-tabular text-[#526057] dark:text-[#B9C5BD]">
              <Phone className="w-3.5 h-3.5" />
              <span>{savedPhone}</span>
            </span>
          </div>
          {savedToast && (
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#123524] dark:text-[#9BB39E]">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>{savedToast}</span>
            </span>
          )}
        </div>
      )}

      {/* Due Checklist OR "All done today, send an update?" Prompt */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-semibold text-[#123524] dark:text-[#F3EFE6]">
            {t('caretaker.dueChecklistTitle')} ({dueTodayPlants.length})
          </span>
          <span className="text-[11px] text-[#526057] dark:text-[#9BB39E]">
            {t('caretaker.readOnlyNote')}
          </span>
        </div>

        {!hasDueTasks ? (
          <div
            data-testid="caretaker-all-done-prompt"
            className="rounded-xl border border-[#123524]/25 dark:border-[#9BB39E]/30 bg-[#E4EAD9]/75 dark:bg-[#1E2E24] p-4 flex items-start gap-3"
          >
            <CheckCircle2 className="w-5 h-5 text-[#123524] dark:text-[#A9CBB2] shrink-0 mt-0.5" />
            <div className="space-y-0.5 text-xs">
              <p className="font-semibold text-[#123524] dark:text-[#F3EFE6]">
                {isHi ? 'आज के सभी काम पूरे हो गए — क्या अपडेट भेजें?' : 'All done today, send an update?'}
              </p>
              <p className="text-[#2B4334] dark:text-[#B9C5BD]">
                {isHi
                  ? 'नीचे संदेश संपादित करें और अपने केयरटेकर को WhatsApp पर सूचित करें।'
                  : 'Edit the update below and manually share it with your caretaker on WhatsApp.'}
              </p>
            </div>
          </div>
        ) : (
          <div
            aria-readonly="true"
            className="rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-[#F7F3E8] dark:bg-[#111714] divide-y divide-[#DED7C6]/70 dark:divide-[#2A3830]/70"
          >
            {dueTodayPlants.map((plant) => (
              <div
                key={plant.id}
                className="px-3 sm:px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs"
              >
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0 flex-1">
                  <span
                    aria-hidden="true"
                    className="w-4 h-4 rounded-sm border border-[#123524]/50 dark:border-[#9BB39E]/50 inline-block shrink-0"
                  />
                  <span className="font-semibold text-[#1D2923] dark:text-[#F3EFE6] truncate max-w-full">
                    {plant.name}
                  </span>
                  <span className="text-[#526057] dark:text-[#9BB39E] shrink-0">
                    — {formatTaskTypeLabel(plant.task_type)}
                  </span>
                </div>
                <span className="font-mono-tabular text-[11px] text-[#526057] dark:text-[#B9C5BD] shrink-0">
                  {isHi ? `देय ${plant.next_due_date}` : `Due ${plant.next_due_date}`}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Editable WhatsApp Message Preview (Manual Send Only) */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor="caretaker-whatsapp-message"
            className="text-xs font-semibold text-[#123524] dark:text-[#F3EFE6]"
          >
            {isHi ? 'WhatsApp संदेश (संपादित करें)' : "Today's WhatsApp message (editable)"}
          </label>
          {messageDirty && (
            <button
              type="button"
              onClick={() => {
                setMessageDirty(false);
                setCustomMessage(defaultMessage);
              }}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#123524] dark:text-[#A9CBB2] hover:underline min-h-[36px] px-2"
            >
              <RotateCcw className="w-3 h-3" />
              <span>{isHi ? 'डिफ़ॉल्ट पर रीसेट करें' : 'Reset message'}</span>
            </button>
          )}
        </div>
        <textarea
          id="caretaker-whatsapp-message"
          data-testid="caretaker-message-editor"
          rows={4}
          value={activeMessage}
          onChange={(e) => {
            setMessageDirty(true);
            setCustomMessage(e.target.value);
          }}
          className="w-full rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-[#F7F3E8] dark:bg-[#111714] px-3.5 py-2.5 text-xs text-[#1D2923] dark:text-[#F3EFE6] leading-relaxed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524]"
        />
      </div>

      {/* Manual Send Action */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {waUrl ? (
          <a
            href={waUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => onCaretakerUpdateSent?.()}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#123524] px-5 py-3 text-xs font-semibold text-[#F7F3E8] hover:bg-[#1B4A33] transition-colors min-h-[48px]"
          >
            <Send className="w-4 h-4 shrink-0" />
            <span>
              {isHi
                ? 'WhatsApp पर आज का अपडेट भेजें'
                : "Send today's update on WhatsApp"}
            </span>
          </a>
        ) : (
          <button
            type="button"
            disabled
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#E4DDD0] dark:bg-[#2A3830] px-5 py-3 text-xs font-semibold text-[#526057] dark:text-[#9BB39E] cursor-not-allowed min-h-[48px]"
          >
            <Send className="w-4 h-4 shrink-0" />
            <span>
              {isHi
                ? 'WhatsApp पर आज का अपडेट भेजें'
                : "Send today's update on WhatsApp"}
            </span>
          </button>
        )}

        {!formattedSavedDigits && (
          <p className="text-xs text-[#B34B2D] dark:text-[#F4A088]">
            {t('caretaker.needValidNumber')}
          </p>
        )}
      </div>
    </section>
  );
};
