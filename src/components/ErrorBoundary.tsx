import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error.message || 'An unexpected application error occurred.',
    };
  }

  override componentDidCatch(error: Error): void {
    console.error('FocusGuard Admin ErrorBoundary caught:', error);
  }

  private handleReset = () => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  override render() {
    if (this.state.hasError) {
      let parsedDetail: string | null = null;
      try {
        const parsed = JSON.parse(this.state.errorMessage) as {
          error?: string;
          operationType?: string;
          path?: string;
        };
        if (parsed.error) {
          parsedDetail = `${parsed.operationType?.toUpperCase() ?? 'OPERATION'} on ${parsed.path ?? 'Firestore'}: ${parsed.error}`;
        }
      } catch {
        parsedDetail = null;
      }

      return (
        <div className="min-h-screen bg-neutral-50 dark:bg-black flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-white dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 rounded-xl p-8">
            <div className="flex items-center gap-3 text-black dark:text-white mb-4">
              <AlertTriangle className="w-6 h-6 shrink-0" />
              <h1 className="text-xl font-semibold text-black dark:text-white">
                FocusGuard Operations Interrupted
              </h1>
            </div>
            <p className="text-sm text-neutral-700 dark:text-neutral-300 leading-relaxed mb-4">
              A database or runtime operation failed and was safely intercepted before corrupting
              institutional state.
            </p>
            <div className="bg-neutral-50 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-lg p-3 mb-6 font-mono text-xs text-black dark:text-white break-words">
              {parsedDetail ?? this.state.errorMessage}
            </div>
            <button
              type="button"
              onClick={this.handleReset}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white dark:text-black bg-black dark:bg-white rounded-lg hover:bg-neutral-800 dark:hover:bg-neutral-200 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              Restore Admin Workspace
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
