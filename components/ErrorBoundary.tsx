import React from 'react';

type ErrorBoundaryState = {
  hasError: boolean;
  errorMessage: string | null;
};

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, errorMessage: null };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    const message = error instanceof Error ? error.message : 'Unknown error';
    return { hasError: true, errorMessage: message };
  }

  componentDidCatch(error: unknown) {
    // Keep console output for debugging; UI shows a friendly message.
    // eslint-disable-next-line no-console
    console.error('ErrorBoundary caught error:', error);
  }

  private handleReload = () => {
    window.location.reload();
  };

  private handleDismiss = () => {
    this.setState({ hasError: false, errorMessage: null });
  };

  render() {
    if (!this.state.hasError) return this.props.children;

    return (
      <div
        className="theme-aware"
        style={{
          minHeight: '100vh',
          padding: 24,
          background: 'var(--app-bg)',
          color: 'var(--text-primary)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <div
          style={{
            width: 'min(720px, 92vw)',
            borderRadius: 24,
            border: '1px solid var(--border-color)',
            background: 'var(--panel-strong)',
            boxShadow: 'var(--shadow-soft)',
            padding: 20,
          }}
        >
          <div style={{ fontSize: 16, fontWeight: 700, marginBottom: 8 }}>Something went wrong</div>
          <div style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 14 }}>
            The app hit an unexpected error. You can reload, or dismiss and keep working.
          </div>
          {this.state.errorMessage && (
            <div
              style={{
                fontSize: 12,
                padding: 12,
                borderRadius: 16,
                background: 'var(--panel-soft)',
                border: '1px solid var(--border-color)',
                color: 'var(--text-secondary)',
                marginBottom: 14,
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
              }}
            >
              {this.state.errorMessage}
            </div>
          )}
          <div style={{ display: 'flex', gap: 10 }}>
            <button
              type="button"
              onClick={this.handleReload}
              style={{
                borderRadius: 16,
                border: '1px solid var(--border-strong)',
                background: 'var(--primary-bg)',
                color: 'var(--primary-text)',
                padding: '10px 14px',
                fontSize: 13,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Reload
            </button>
            <button
              type="button"
              onClick={this.handleDismiss}
              style={{
                borderRadius: 16,
                border: '1px solid var(--border-color)',
                background: 'transparent',
                color: 'var(--text-secondary)',
                padding: '10px 14px',
                fontSize: 13,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Dismiss
            </button>
          </div>
        </div>
      </div>
    );
  }
}

