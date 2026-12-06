import React from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from './lib/router';
import { AuthProvider } from './lib/auth';
import { ConfirmProvider, ToastProvider } from './ui/core';
import { App } from './App';

try { if (JSON.parse(localStorage.getItem('rhq.dark') || 'false')) document.documentElement.classList.add('dark'); } catch { /* ignore */ }

class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    if (this.state.error) return (
      <div className="flex min-h-screen items-center justify-center p-6">
        <div className="max-w-md text-center"><p className="font-display text-xl font-semibold">Something went wrong</p><p className="mt-2 text-sm text-slate-500">{this.state.error.message}</p>
          <button className="mt-4 rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white" onClick={() => location.reload()}>Reload</button></div>
      </div>
    );
    return this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <RouterProvider>
        <ToastProvider>
          <ConfirmProvider>
            <AuthProvider>
              <App />
            </AuthProvider>
          </ConfirmProvider>
        </ToastProvider>
      </RouterProvider>
    </ErrorBoundary>
  </React.StrictMode>,
);
