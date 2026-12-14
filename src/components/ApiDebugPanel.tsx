import React, { useEffect, useState } from 'react';
import { Bug, ChevronDown, ChevronUp, Trash2 } from 'lucide-react';
import {
  clearApiDebugLogs,
  getApiDebugLogs,
  subscribeApiDebugLogs,
  type ApiDebugEntry,
} from '../lib/apiClient';

interface ApiDebugPanelProps {
  forceVisible?: boolean;
}

export const ApiDebugPanel: React.FC<ApiDebugPanelProps> = ({ forceVisible = false }) => {
  const [logs, setLogs] = useState<ApiDebugEntry[]>(() => getApiDebugLogs());
  const [expanded, setExpanded] = useState(false);

  const isTestOrDebugQuery =
    forceVisible ||
    (typeof window !== 'undefined' &&
      (window.location.search.includes('debug=1') ||
        window.localStorage?.getItem('plantify_api_debug') === '1'));

  useEffect(() => {
    setLogs(getApiDebugLogs());
    return subscribeApiDebugLogs(() => {
      setLogs(getApiDebugLogs());
    });
  }, []);

  if (!isTestOrDebugQuery) {
    return null;
  }

  return (
    <section
      aria-label="Test-mode API debug log"
      className="rounded-2xl border border-[#1F4E3D]/35 bg-[#FAF8F3] dark:bg-[#111714] p-3 text-xs space-y-2"
    >
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="inline-flex items-center gap-2 font-semibold text-[#1F4E3D] dark:text-[#9BB39E]"
        >
          <Bug className="w-3.5 h-3.5" />
          <span>API Debug Trace ({logs.length})</span>
          {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        </button>

        {logs.length > 0 && (
          <button
            type="button"
            onClick={() => clearApiDebugLogs()}
            className="inline-flex items-center gap-1 rounded-lg border border-[#E4DDD0] dark:border-[#2A3830] px-2 py-1 text-[11px] text-[#526057] dark:text-[#B9C5BD]"
          >
            <Trash2 className="w-3 h-3" />
            <span>Clear</span>
          </button>
        )}
      </div>

      {expanded && (
        <div className="space-y-2 max-h-72 overflow-y-auto">
          {logs.length === 0 ? (
            <p className="text-[11px] text-[#526057] dark:text-[#9BB39E]">
              No /api calls recorded yet. Run a camera scan or plant search to inspect raw responses.
            </p>
          ) : (
            logs.map((entry) => (
              <div
                key={entry.id}
                className={`rounded-xl border p-2.5 space-y-1 font-mono-tabular text-[11px] ${
                  entry.ok
                    ? 'border-[#1F4E3D]/30 bg-white dark:bg-[#1A231E]'
                    : 'border-[#C26A4A]/40 bg-[#FDF2EE] dark:bg-[#3A211A]'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                    {entry.method} {entry.url}
                  </span>
                  <span className="text-[#526057] dark:text-[#9BB39E]">
                    HTTP {entry.status} · {entry.contentType} · {entry.durationMs}ms
                  </span>
                </div>
                <pre className="whitespace-pre-wrap break-all text-[10px] text-[#526057] dark:text-[#B9C5BD] max-h-24 overflow-y-auto">
                  {entry.rawBodyPreview}
                </pre>
              </div>
            ))
          )}
        </div>
      )}
    </section>
  );
};
