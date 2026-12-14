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

interface TabErrorBoundaryProps {
  children: React.ReactNode;
  tabLabel?: string;
  language?: 'en' | 'hi';
  resetKey?: string;
  onRetry?: () => void;
}

interface TabErrorBoundaryState {
  hasError: boolean;
  retryNonce: number;
}

export class TabErrorBoundary extends React.Component<
  TabErrorBoundaryProps,
  TabErrorBoundaryState
> {
  constructor(props: TabErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, retryNonce: 0 };
  }

  static getDerivedStateFromError(): Partial<TabErrorBoundaryState> {
    return { hasError: true };
  }

  componentDidUpdate(prevProps: TabErrorBoundaryProps) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false });
    }
  }

  handleRetry = () => {
    this.setState((prev) => ({ hasError: false, retryNonce: prev.retryNonce + 1 }));
    this.props.onRetry?.();
  };

  render() {
    if (this.state.hasError) {
      const isHi = this.props.language === 'hi';
      const sectionName = this.props.tabLabel || (isHi ? 'यह सेक्शन' : 'this section');
      return (
        <div
          role="alert"
          data-testid="tab-error-boundary-fallback"
          className="rounded-3xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-6 sm:p-8 text-center space-y-4 max-w-lg mx-auto my-6"
        >
          <div className="w-12 h-12 rounded-2xl bg-[#FDF2EE] dark:bg-[#3A211A] text-[#C26A4A] flex items-center justify-center mx-auto">
            <ShieldAlert className="w-6 h-6" aria-hidden="true" />
          </div>
          <div className="space-y-1.5">
            <h2 className="font-display text-lg sm:text-xl font-semibold text-[#123524] dark:text-[#F3EFE6]">
              {isHi
                ? `${sectionName} लोड नहीं हो सका`
                : `We couldn't display ${sectionName}`}
            </h2>
            <p className="text-xs sm:text-sm text-[#526057] dark:text-[#B9C5BD] leading-relaxed">
              {isHi
                ? 'कुछ अनपेक्षित गड़बड़ी हो गई। आपके पौधे सुरक्षित हैं — कृपया फिर कोशिश करें।'
                : 'Something unexpected interrupted this view. Your plants are safe — tap Retry to load it again.'}
            </p>
          </div>
          <button
            type="button"
            onClick={this.handleRetry}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#123524] px-5 py-2.5 text-sm font-semibold text-[#F7F3E8] hover:bg-[#1B4A33] min-h-[48px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524]"
          >
            <RefreshCw className="w-4 h-4" aria-hidden="true" />
            <span>{isHi ? 'फिर कोशिश करें' : 'Retry'}</span>
          </button>
        </div>
      );
    }

    return (
      <React.Fragment key={this.state.retryNonce}>
        {this.props.children}
      </React.Fragment>
    );
  }
}
