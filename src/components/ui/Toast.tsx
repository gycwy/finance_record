import React from 'react';
import { AlertCircle, CheckCircle2 } from 'lucide-react';

export interface ToastState {
  message: string;
  tone: 'success' | 'error';
}

interface ToastProps {
  toast: ToastState | null;
}

export const Toast: React.FC<ToastProps> = ({ toast }) => {
  if (!toast) return null;
  const isError = toast.tone === 'error';
  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed top-4 left-1/2 -translate-x-1/2 z-[60] w-[calc(100%-32px)] max-w-[408px] pointer-events-none"
    >
      <div
        className={`flex items-center gap-2.5 px-4 py-3 rounded-2xl border shadow-lg text-sm font-medium ${
          isError
            ? 'bg-red-50 border-red-200 text-red-800'
            : 'bg-slate-900 border-slate-800 text-white'
        }`}
      >
        {isError ? (
          <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
        ) : (
          <CheckCircle2 className="w-4 h-4 text-teal-400 shrink-0" />
        )}
        <span className="leading-snug">{toast.message}</span>
      </div>
    </div>
  );
};
