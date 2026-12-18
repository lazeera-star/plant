import React, { useEffect, useState } from 'react';
import { Check, Copy, RefreshCw, X } from 'lucide-react';
import { getApiDebugLogs, type ApiDebugEntry } from '../lib/apiClient';
import { fetchScanDebugInfoApi, type GeminiFailureLogItem } from '../services/plantApiService';
import type { SupportedLanguage } from '../types';

interface GeminiDebugPanelProps {
  open: boolean;
  language: SupportedLanguage;
  onClose: () => void;
}

export const GeminiDebugPanel: React.FC<GeminiDebugPanelProps> = ({
  open,
  language,
  onClose,
}) => {
  const [geminiFailures, setGeminiFailures] = useState<GeminiFailureLogItem[]>([]);
  const [clientLogs, setClientLogs] = useState<ApiDebugEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const loadLogs = async () => {
    setLoading(true);
    setFetchError(null);
    setClientLogs(getApiDebugLogs().slice(0, 10));
    try {
      const info = await fetchScanDebugInfoApi();
      setGeminiFailures(info.geminiFailures.slice(0, 10));
    } catch (err) {
      setFetchError(err instanceof Error ? err.message : 'Unable to fetch server logs.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    void loadLogs();
  }, [open]);

  if (!open) return null;

  const exportText = JSON.stringify(
    {
      capturedAt: new Date().toISOString(),
      userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
      online: typeof navigator !== 'undefined' ? navigator.onLine : true,
      geminiFailures: geminiFailures.slice(0, 10),
      recentClientApiCalls: clientLogs.slice(0, 10).map((entry) => ({
        timestamp: entry.timestamp,
        method: entry.method,
        url: entry.url,
        status: entry.status,
        durationMs: entry.durationMs,
        ok: entry.ok,
        errorCode: entry.errorCode,
      })),
    },
    null,
    2,
  );

  const handleCopy = async () => {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(exportText);
      } else {
        const area = document.createElement('textarea');
        area.value = exportText;
        area.setAttribute('readonly', 'true');
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        document.execCommand('copy');
        document.body.removeChild(area);
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={language === 'hi' ? 'स्कैन डीबग लॉग' : 'Gemini Scan Debug Logs'}
      data-testid="gemini-debug-panel"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-3 sm:p-6"
    >
      <div className="w-full max-w-2xl max-h-[85dvh] rounded-2xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#161F1A] text-[#1D2923] dark:text-[#F3EFE6] shadow-xl flex flex-col overflow-hidden">
        <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-[#DED7C6] dark:border-[#2A3830]">
          <div className="min-w-0">
            <h2 className="font-display text-base font-semibold truncate">
              {language === 'hi' ? 'Gemini विफलता लॉग (अंतिम 10)' : 'Gemini Failure Log (Last 10)'}
            </h2>
            <p className="text-[11px] text-[#526057] dark:text-[#9BB39E]">
              {language === 'hi'
                ? 'कोई फ़ोटो डेटा या गोपनीय कुंजी नहीं दिखाई जाती।'
                : 'Metadata only — never includes image data or secrets.'}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void handleCopy()}
              data-testid="debug-panel-copy-btn"
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#123524] px-3 py-2 text-xs font-semibold text-[#F7F3E8] min-h-[44px]"
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? (language === 'hi' ? 'कॉपी हुआ' : 'Copied') : language === 'hi' ? 'कॉपी' : 'Copy'}</span>
            </button>
            <button
              type="button"
              onClick={() => void loadLogs()}
              disabled={loading}
              aria-label="Refresh logs"
              className="inline-flex items-center justify-center rounded-xl border border-[#DED7C6] dark:border-[#2A3830] px-2.5 py-2 text-xs min-h-[44px] min-w-[44px]"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close debug panel"
              className="inline-flex items-center justify-center rounded-xl border border-[#DED7C6] dark:border-[#2A3830] px-2.5 py-2 text-xs min-h-[44px] min-w-[44px]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-4 overflow-y-auto space-y-3 text-xs">
          {fetchError && (
            <div className="rounded-xl border border-[#C26A4A]/40 bg-[#FDF2EE] dark:bg-[#3A211A] p-3 text-[#C26A4A]">
              {fetchError}
            </div>
          )}

          {geminiFailures.length === 0 && !loading ? (
            <div className="rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] p-4 text-[#526057] dark:text-[#9BB39E]">
              {language === 'hi'
                ? 'इस सर्वर सत्र में अभी तक कोई Gemini विफलता दर्ज नहीं हुई है।'
                : 'No Gemini failures recorded in this server session yet.'}
            </div>
          ) : (
            <div className="space-y-2">
              {geminiFailures.map((item) => (
                <div
                  key={item.id}
                  className="rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] p-3 font-mono text-[11px] space-y-1 break-all"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
                    <span>
                      {item.code} ({item.statusCode}) · {item.model}
                    </span>
                    <span className="text-[#526057] dark:text-[#9BB39E]">{item.timestamp}</span>
                  </div>
                  <div className="text-[#526057] dark:text-[#B9C5BD]">
                    step={item.step} · attempt={item.attempt} · elapsed={item.elapsedMs}ms · bytes=
                    {item.requestBodyBytes} · thinking={item.thinkingSetting}
                  </div>
                  <div className="text-[#8F530B] dark:text-[#F3C677]">
                    error.name={item.errorName} · cause.code={item.errorCauseCode}
                  </div>
                </div>
              ))}
            </div>
          )}

          {clientLogs.length > 0 && (
            <div className="space-y-1.5 pt-2 border-t border-[#DED7C6] dark:border-[#2A3830]">
              <p className="font-semibold text-[#526057] dark:text-[#9BB39E]">
                {language === 'hi' ? 'हाल के क्लाइंट API कॉल' : 'Recent Client API Calls'}
              </p>
              {clientLogs.slice(0, 5).map((entry) => (
                <div
                  key={entry.id}
                  className="rounded-lg bg-[#F3EFE6] dark:bg-[#111714] px-2.5 py-1.5 font-mono text-[10px] flex flex-wrap justify-between gap-2"
                >
                  <span>
                    {entry.method} {entry.url} → {entry.status} {entry.errorCode || (entry.ok ? 'OK' : 'ERR')}
                  </span>
                  <span>{entry.durationMs}ms</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
