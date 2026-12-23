import React from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useCanteen } from '../services/canteenContext';
import { SaptienPayCheckoutPanel } from './SaptienPayCheckoutPanel';

export const SaptienPayCheckoutModal: React.FC = () => {
  const {
    settings,
    pendingGatewaySession,
    completePendingGatewaySession,
    cancelPendingGatewaySession,
  } = useCanteen();

  if (!pendingGatewaySession || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[70] overflow-y-auto overscroll-y-contain touch-pan-y bg-slate-950/75 p-2.5 sm:p-4 lg:backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="SaptienPay Payment Gateway Checkout"
    >
      <div className="flex min-h-full items-start justify-center pt-2 pb-24 sm:items-center sm:py-6">
        <div className="relative w-full max-w-md rounded-3xl sm:my-auto">
          <button
            type="button"
            onClick={() => cancelPendingGatewaySession()}
            aria-label="Close SaptienPay checkout"
            className="absolute top-3 right-3 z-20 flex h-9 w-9 items-center justify-center rounded-full border border-white/20 bg-slate-800/90 text-slate-200 shadow-md hover:bg-slate-700 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>

          <SaptienPayCheckoutPanel
            session={pendingGatewaySession}
            requireUtrOnLiveUpi={settings.requireUtrOnLiveUpi !== false}
            showOpenStandaloneLink
            onSuccess={(paidSession) => completePendingGatewaySession(paidSession)}
            onCancel={() => cancelPendingGatewaySession()}
          />
        </div>
      </div>
    </div>,
    document.body
  );
};
