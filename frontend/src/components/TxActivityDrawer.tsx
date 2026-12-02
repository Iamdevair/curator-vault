import { useRef } from 'react';
import {
  CheckCircle2,
  Clock,
  ExternalLink,
  Loader2,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { useFocusTrap } from '../lib/focusTrap';
import { formatTimestamp, getTxUrl, shortenAddress } from '../lib/format';
import type { ToastItem, TxItem } from '../types';

export interface TxActivityDrawerProps {
  open: boolean;
  txs: TxItem[];
  toasts: ToastItem[];
  onClose: () => void;
  onDismissToast: (id: string) => void;
  onClearTxs: () => void;
  returnFocusRef?: React.RefObject<HTMLButtonElement>;
}

function getStatusPillClass(status: TxItem['status']): string {
  switch (status) {
    case 'confirmed':
      return 'pill success';
    case 'failed':
      return 'pill danger';
    case 'pending':
    case 'simulating':
      return 'pill accent';
  }
}

function getStatusLabel(status: TxItem['status']): string {
  switch (status) {
    case 'simulating':
      return 'Simulating…';
    case 'pending':
      return 'Pending…';
    case 'confirmed':
      return 'Confirmed';
    case 'failed':
      return 'Failed';
  }
}

export function TxActivityDrawer({
  open,
  txs,
  toasts,
  onClose,
  onDismissToast,
  onClearTxs,
  returnFocusRef,
}: TxActivityDrawerProps) {
  const drawerRef = useRef<HTMLElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);

  useFocusTrap({
    open,
    containerRef: drawerRef,
    onClose,
    initialFocusRef: closeBtnRef,
    returnFocusRef,
  });

  return (
    <>
      <div
        className="toast-stack"
        aria-live="polite"
        aria-atomic="false"
        data-testid="toast-region"
      >
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className={`toast-card ${toast.kind === 'success' ? 'success' : toast.kind === 'error' ? 'error' : ''}`}
            role="status"
          >
            <div className="toast-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                {toast.kind === 'success' && (
                  <CheckCircle2 size={16} aria-hidden="true" color="var(--status-success)" />
                )}
                {toast.kind === 'error' && (
                  <XCircle size={16} aria-hidden="true" color="var(--status-danger)" />
                )}
                {toast.kind === 'info' && (
                  <Clock size={16} aria-hidden="true" color="var(--accent-primary)" />
                )}
                <span className="toast-title">{toast.title}</span>
              </div>
              <button
                type="button"
                className="btn btn-icon-sm"
                aria-label="Dismiss notification"
                onClick={() => onDismissToast(toast.id)}
              >
                <X size={14} aria-hidden="true" />
              </button>
            </div>
            <p className="toast-body">{toast.message}</p>
            {toast.recovery && (
              <p className="toast-body" style={{ color: 'var(--text-primary)' }}>
                {toast.recovery}
              </p>
            )}
            {toast.actionUrl && (
              <a
                href={toast.actionUrl}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="toast-action-link"
                style={{ fontSize: '0.8rem', fontWeight: 600 }}
              >
                {toast.actionLabel ?? 'Open link'} ↗
              </a>
            )}
            {toast.txHash && (
              <a
                href={getTxUrl(toast.txHash)}
                target="_blank"
                rel="noopener noreferrer"
                className="mono"
                style={{ fontSize: '0.8rem', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
              >
                <span translate="no">{shortenAddress(toast.txHash, 6)}</span>
                <ExternalLink size={12} aria-hidden="true" />
              </a>
            )}
          </div>
        ))}
      </div>

      {open && (
        <>
          <div className="drawer-backdrop" onClick={onClose} aria-hidden="true" />
          <aside
            ref={drawerRef}
            id="tx-activity-drawer"
            role="dialog"
            aria-modal="true"
            aria-labelledby="activity-drawer-title"
            data-testid="tx-activity-drawer"
            className="drawer-panel"
            tabIndex={-1}
          >
            <div className="drawer-header">
              <h2 id="activity-drawer-title" style={{ fontSize: '1.1rem' }}>
                Session Transaction Activity
              </h2>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <button
                  type="button"
                  className="btn sm"
                  onClick={onClearTxs}
                  disabled={txs.length === 0}
                  data-testid="clear-tx-history-btn"
                >
                  <Trash2 size={14} aria-hidden="true" />
                  <span>Clear History</span>
                </button>
                <button
                  ref={closeBtnRef}
                  type="button"
                  className="btn btn-icon-sm"
                  aria-label="Close activity drawer"
                  onClick={onClose}
                  data-testid="close-activity-drawer-btn"
                >
                  <X size={16} aria-hidden="true" />
                </button>
              </div>
            </div>

            {txs.length === 0 ? (
              <div className="disclosure-box" data-testid="tx-history-empty">
                No transactions submitted in this session. Simulated and confirmed Sepolia
                transactions will appear here with explorer links and error recovery details.
              </div>
            ) : (
              <ul className="tx-list">
                {txs.map((tx) => (
                  <li key={tx.id} className="tx-card">
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: '8px',
                      }}
                    >
                      <strong style={{ fontSize: '0.92rem' }}>{tx.label}</strong>
                      <span className={getStatusPillClass(tx.status)}>
                        {(tx.status === 'simulating' || tx.status === 'pending') && (
                          <Loader2 size={12} className="spin" aria-hidden="true" />
                        )}
                        <span>{getStatusLabel(tx.status)}</span>
                      </span>
                    </div>

                    <div
                      className="num"
                      style={{
                        display: 'flex',
                        flexWrap: 'wrap',
                        justifyContent: 'space-between',
                        gap: '8px',
                        fontSize: '0.8rem',
                        color: 'var(--text-muted)',
                      }}
                    >
                      <span>{formatTimestamp(tx.createdAt)}</span>
                      {tx.blockNumber !== undefined && (
                        <span>Block #{tx.blockNumber.toString()}</span>
                      )}
                    </div>

                    {tx.steps.length > 0 && (
                      <ul className="tx-step-list">
                        {tx.steps.map((step) => (
                          <li key={step.id}>
                            <span>
                              {step.status === 'completed'
                                ? '[Done]'
                                : step.status === 'failed'
                                  ? '[Failed]'
                                  : step.status === 'active'
                                    ? '[Active]'
                                    : '[Queued]'}{' '}
                              {step.label}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}

                    {tx.error && (
                      <div className="banner danger" style={{ padding: '8px 10px', fontSize: '0.82rem' }}>
                        <div>
                          <strong>{tx.error.title}:</strong> {tx.error.message}{' '}
                          <span>{tx.error.recovery}</span>
                          {tx.error.actionUrl && (
                            <>
                              {' '}
                              <a
                                href={tx.error.actionUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                style={{ fontWeight: 600 }}
                              >
                                {tx.error.actionLabel ?? 'Open link'} ↗
                              </a>
                            </>
                          )}
                        </div>
                      </div>
                    )}

                    {tx.hash && (
                      <a
                        href={getTxUrl(tx.hash)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mono"
                        style={{
                          fontSize: '0.8rem',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                        }}
                      >
                        <span>View on Etherscan</span>
                        <span translate="no">({shortenAddress(tx.hash, 6)})</span>
                        <ExternalLink size={12} aria-hidden="true" />
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </aside>
        </>
      )}
    </>
  );
}
