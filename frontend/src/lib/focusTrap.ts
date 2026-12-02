import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';

export const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export interface UseFocusTrapOptions {
  open: boolean;
  containerRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  initialFocusRef?: RefObject<HTMLElement | null>;
  returnFocusRef?: RefObject<HTMLElement | null>;
  disableEscape?: boolean;
}

export function useFocusTrap({
  open,
  containerRef,
  onClose,
  initialFocusRef,
  returnFocusRef,
  disableEscape = false,
}: UseFocusTrapOptions): void {
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      wasOpenRef.current = true;
      previousFocusRef.current = document.activeElement as HTMLElement | null;

      const preferred = initialFocusRef?.current;
      const containerEl = containerRef.current;
      if (preferred) {
        preferred.focus();
      } else if (containerEl) {
        const focusables = containerEl.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
        if (focusables.length > 0) {
          focusables[0].focus();
        } else {
          containerEl.focus();
        }
      }
    } else if (!open && wasOpenRef.current) {
      wasOpenRef.current = false;
      const target = returnFocusRef?.current ?? previousFocusRef.current;
      target?.focus();
      previousFocusRef.current = null;
    }
  }, [open, containerRef, initialFocusRef, returnFocusRef]);

  useEffect(() => {
    return () => {
      if (wasOpenRef.current) {
        const target = returnFocusRef?.current ?? previousFocusRef.current;
        target?.focus();
        previousFocusRef.current = null;
        wasOpenRef.current = false;
      }
    };
  }, [returnFocusRef]);

  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (!disableEscape) {
          event.preventDefault();
          onCloseRef.current();
        }
        return;
      }

      if (event.key === 'Tab') {
        const containerEl = containerRef.current;
        if (!containerEl) return;

        const focusables = Array.from(
          containerEl.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
        );
        if (focusables.length === 0) {
          event.preventDefault();
          containerEl.focus();
          return;
        }

        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement;

        if (event.shiftKey) {
          if (active === first || !containerEl.contains(active)) {
            event.preventDefault();
            last.focus();
          }
        } else if (active === last || !containerEl.contains(active)) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, containerRef, disableEscape]);
}
