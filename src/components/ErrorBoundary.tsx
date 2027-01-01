import React from 'react';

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
    return {
      hasError: true,
      message: error?.message || 'Algo não funcionou como esperado.',
    };
  }

  componentDidCatch(error: Error): void {
    console.error('ApiGrade UI ErrorBoundary:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white border border-slate-200 rounded-3xl p-8 text-center space-y-4">
            <h1 className="font-display text-2xl font-bold text-slate-900">Ops! Algo parou</h1>
            <p className="text-sm text-slate-600 leading-relaxed">
              Não se preocupe — clique no botão abaixo para reabrir a página.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full py-3 px-5 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-2xl transition-colors cursor-pointer"
            >
              Reabrir página
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
