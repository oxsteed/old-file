import { Component } from 'react';
import { useNavigate } from 'react-router-dom';
import logger from '../utils/logger';
import { withTranslation } from 'react-i18next';

class OrderErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = {
      hasError: false,
      error: null,
      errorInfo: null,
      errorCount: 0
    };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true };
  }

  componentDidCatch(error, errorInfo) {
    this.setState(prevState => ({
      error,
      errorInfo,
      errorCount: prevState.errorCount + 1
    }));

    // Log error to monitoring service
    logger.error('Order page error boundary caught error', {
      error: error.toString(),
      component: this.props.componentName,
      message: error.message,
      stack: error.stack
    });
  }

  handleReset = () => {
    this.setState({
      hasError: false,
      error: null,
      errorInfo: null
    });
  };

  render() {
    const { t } = this.props;
    const componentName = this.props.componentNameKey
      ? t(this.props.componentNameKey)
      : this.props.componentName || t('orderErrorBoundary.defaultComponentName');

    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[var(--color-bg)]">
          <div className="max-w-md w-full bg-[var(--color-surface)] border border-[var(--color-border)] rounded-lg shadow-lg p-8">
            <div className="mb-6">
              <h1 className="text-2xl font-bold text-red-600 mb-2">{t('orderErrorBoundary.title')}</h1>
              <p className="text-[var(--color-text-muted)]">
                {t('orderErrorBoundary.unexpectedMessage', {
                  componentName,
                })}
              </p>
            </div>

            {import.meta.env.DEV && this.state.error && (
              <details className="mb-6 bg-[var(--color-surface-2)] p-4 rounded text-xs font-mono text-red-700 overflow-auto max-h-40">
                <summary className="cursor-pointer font-semibold mb-2">
                  {t('orderErrorBoundary.errorDetails')}
                </summary>
                <p>{this.state.error.toString()}</p>
                {this.state.errorInfo && (
                  <pre className="mt-2 whitespace-pre-wrap break-words">
                    {this.state.errorInfo.componentStack}
                  </pre>
                )}
              </details>
            )}

            <div className="flex gap-3">
              <button
                onClick={this.handleReset}
                className="flex-1 bg-primary text-fg-white py-2 rounded-lg hover:bg-primary-dark font-medium" data-track="ui.da32bf48eb.1"
              >
                {t('orderErrorBoundary.tryAgain')}
              </button>
              <a
                href="/orders"
                className="flex-1 bg-[var(--color-surface-2)] text-[var(--color-text)] py-2 rounded-lg hover:bg-[var(--color-surface-3)] font-medium text-center" data-track="ui.da32bf48eb.2"
              >
                {t('orderErrorBoundary.backToOrders')}
              </a>
            </div>

            {this.state.errorCount > 3 && (
              <p className="mt-4 text-sm text-fg-gray-muted text-center">
                {t('orderErrorBoundary.persistentErrors')}
              </p>
            )}
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

export default withTranslation('common')(OrderErrorBoundary);
