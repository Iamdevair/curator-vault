import { useEffect, useId, useRef, useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { useFocusTrap } from '../lib/focusTrap';

export interface ConfirmModalDetail {
  label: string;
  value: string;
}

export interface ConfirmModalProps {
  open: boolean;
  title: string;
  description: string;
  details?: ConfirmModalDetail[];
  confirmLabel: string;
  cancelLabel?: string;
  tone?: 'primary' | 'warning' | 'danger';
  loading?: boolean;
  requirePhrase?: string;
  phraseLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmModal({
  open,
  title,
  description,
  details,
  confirmLabel,
  cancelLabel = 'Cancel',
  tone = 'warning',
  loading = false,
  requirePhrase,
  phraseLabel,
  onConfirm,
  onCancel,
}: ConfirmModalProps) {
  const titleId = useId();
  const descId = useId();
  const phraseId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const [typedPhrase, setTypedPhrase] = useState('');

  useEffect(() => {
    if (!open) {
      setTypedPhrase('');
    }
  }, [open]);

  useFocusTrap({
    open,
    containerRef: dialogRef,
    onClose: onCancel,
    disableEscape: loading,
  });

  if (!open) return null;

  const confirmBtnClass =
    tone === 'danger'
      ? 'btn danger'
      : tone === 'warning'
        ? 'btn warning'
        : 'btn primary';

  const phraseSatisfied = !requirePhrase || typedPhrase.trim() === requirePhrase;

  return (
    <div
      className="modal-backdrop"
      onClick={() => {
        if (!loading) onCancel();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        data-testid="confirm-modal"
        className="modal-dialog"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <AlertTriangle size={20} aria-hidden="true" />
            <h2 id={titleId} style={{ fontSize: '1.08rem' }}>
              {title}
            </h2>
          </div>
          <button
            type="button"
            className="btn btn-icon-sm"
            aria-label="Close confirmation dialog"
            onClick={onCancel}
            disabled={loading}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <p id={descId} style={{ fontSize: '0.9rem', color: 'var(--text-muted)' }}>
          {description}
        </p>

        {details && details.length > 0 && (
          <dl className="kv-list" style={{ margin: 0 }}>
            {details.map((item) => (
              <div key={item.label} className="kv-item">
                <dt style={{ color: 'var(--text-muted)' }}>{item.label}</dt>
                <dd className="num" style={{ margin: 0, fontWeight: 600 }}>
                  {item.value}
                </dd>
              </div>
            ))}
          </dl>
        )}

        {requirePhrase && (
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label htmlFor={phraseId} className="form-label-row">
              <span>{phraseLabel ?? `Type "${requirePhrase}" to confirm`}</span>
            </label>
            <input
              id={phraseId}
              type="text"
              className="input mono"
              value={typedPhrase}
              onChange={(e) => setTypedPhrase(e.target.value)}
              placeholder={requirePhrase}
              disabled={loading}
              autoComplete="off"
              spellCheck={false}
            />
          </div>
        )}

        <div className="modal-footer">
          <button
            type="button"
            className="btn"
            onClick={onCancel}
            disabled={loading}
            data-testid="confirm-modal-cancel"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            className={confirmBtnClass}
            onClick={onConfirm}
            disabled={loading || !phraseSatisfied}
            data-testid="confirm-modal-submit"
          >
            {loading ? 'Submitting…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
