import React, { Component, ErrorInfo, ReactNode } from 'react';
import { AlertTriangle, RefreshCcw } from 'lucide-react';
import { Language, LOCALES } from '../../locales';

interface PageErrorBoundaryProps {
  resetKey: string;
  language: Language;
  children: ReactNode;
}

interface PageErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  retryAttempt: number;
}

export class PageErrorBoundary extends Component<PageErrorBoundaryProps, PageErrorBoundaryState> {
  state: PageErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
    retryAttempt: 0
  };

  static getDerivedStateFromError(error: Error): Partial<PageErrorBoundaryState> {
    return {
      hasError: true,
      errorMessage: error?.message || ''
    };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Handled gracefully by the fallback UI.
  }

  componentDidUpdate(prevProps: PageErrorBoundaryProps): void {
    if (prevProps.resetKey !== this.props.resetKey && this.state.hasError) {
      this.setState({ hasError: false, errorMessage: '' });
    }
  }

  private handleRetry = (): void => {
    this.setState((prev) => ({
      hasError: false,
      errorMessage: '',
      retryAttempt: prev.retryAttempt + 1
    }));
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return <React.Fragment key={this.state.retryAttempt}>{this.props.children}</React.Fragment>;
    }

    const t = LOCALES[this.props.language];
    return (
      <div
        role="alert"
        className="mx-auto my-12 max-w-lg rounded-2xl border border-rose-200 bg-white p-6 shadow-sm"
      >
        <div className="flex items-start gap-3">
          <div className="rounded-xl bg-rose-50 p-2.5 text-rose-600 shrink-0">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <div className="space-y-2">
            <h3 className="text-base font-bold text-slate-900">{t['moduleError.title']}</h3>
            <p className="text-sm text-slate-600">{t['moduleError.description']}</p>
            {this.state.errorMessage && (
              <p className="rounded-lg bg-slate-50 px-3 py-2 font-mono text-xs text-slate-500 break-words">
                {this.state.errorMessage}
              </p>
            )}
            <div className="flex flex-wrap gap-2 pt-2">
              <button
                type="button"
                onClick={this.handleRetry}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-700 cursor-pointer"
              >
                <RefreshCcw className="h-3.5 w-3.5" />
                {t['moduleError.retry']}
              </button>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                {t['moduleError.reload']}
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }
}
