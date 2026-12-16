import React from 'react';
import { X } from 'lucide-react';
import { useCanteen } from '../services/canteenContext';
import { SaptienPayCheckoutPanel } from './SaptienPayCheckoutPanel';

export const SaptienPayCheckoutModal: React.FC = () => {
  const {
    pendingGatewaySession,
    completePendingGatewaySession,
    cancelPendingGatewaySession,
  } = useCanteen();

  if (!pendingGatewaySession) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-label="SaptienPay Payment Gateway Checkout"
    >
      <div className="relative w-full max-w-md animate-drawer-up">
        <button
          type="button"
          onClick={() => cancelPendingGatewaySession()}
          aria-label="Close SaptienPay checkout"
          className="absolute -top-3 -right-3 z-10 flex h-9 w-9 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-700 shadow-md hover:bg-slate-100 cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>

        <SaptienPayCheckoutPanel
          session={pendingGatewaySession}
          showOpenStandaloneLink
          onSuccess={(paidSession) => completePendingGatewaySession(paidSession)}
          onCancel={() => cancelPendingGatewaySession()}
        />
      </div>
    </div>
  );
};
