import React from 'react';
import { RefreshCw, ShieldAlert } from 'lucide-react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    let display = error.message || 'An unexpected error occurred.';
    try {
      const parsed = JSON.parse(display) as { error?: string; operationType?: string; path?: string };
      if (parsed.error) {
        display = `Database ${parsed.operationType || 'operation'} error on ${parsed.path || 'record'}: ${parsed.error}`;
      }
    } catch {
      // keep message
    }
    return { hasError: true, message: display };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-[100dvh] flex items-center justify-center bg-[#FAF8F3] dark:bg-[#111714] p-4 sm:p-6">
          <div className="max-w-md w-full rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-6 space-y-4">
            <div className="flex items-center gap-3 text-[#C26A4A]">
              <ShieldAlert className="w-6 h-6 shrink-0" />
              <h2 className="font-display text-xl font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                PLANTIFY encountered an error
              </h2>
            </div>
            <p className="text-sm text-[#526057] dark:text-[#B9C5BD] leading-relaxed">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-2 rounded-xl bg-[#1F4E3D] px-4 py-2.5 text-sm font-medium text-[#FAF8F3] hover:bg-[#173B2E] transition-colors"
            >
              <RefreshCw className="w-4 h-4" />
              Reload Application
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
