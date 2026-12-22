import { useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import gsap from 'gsap';
import { X } from 'lucide-react';
import { notifyUiSettledForReload } from '../utils/pwa';
import { IconButton } from './UI';

interface ModalProps {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  maxWidthClass?: string;
}

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

export function Modal({
  open,
  title,
  onClose,
  children,
  maxWidthClass = 'max-w-[420px]',
}: ModalProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const titleId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;

    const previousFocused = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const panel = panelRef.current;
    const reduceMotion = window.matchMedia(
      '(prefers-reduced-motion: reduce)'
    ).matches;

    let tween: gsap.core.Tween | null = null;
    if (panel && !reduceMotion) {
      tween = gsap.fromTo(
        panel,
        { opacity: 0, y: 8 },
        { opacity: 1, y: 0, duration: 0.18, ease: 'power2.out', clearProps: 'transform' }
      );
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onCloseRef.current();
        return;
      }

      if (event.key === 'Tab' && panel) {
        const focusables = Array.from(
          panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
        ).filter((el) => el.offsetParent !== null || el === document.activeElement);

        if (focusables.length === 0) {
          event.preventDefault();
          panel.focus();
          return;
        }

        const first = focusables[0]!;
        const last = focusables[focusables.length - 1]!;
        const current = document.activeElement as HTMLElement | null;

        if (event.shiftKey) {
          if (!current || current === first || !panel.contains(current)) {
            event.preventDefault();
            last.focus();
          }
        } else if (!current || current === last || !panel.contains(current)) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    panel?.focus();

    return () => {
      tween?.kill();
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
      previousFocused?.focus();
      notifyUiSettledForReload();
    };
  }, [open]);

  if (!open) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-[var(--ink-50)]"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={`w-full ${maxWidthClass} max-h-[calc(100dvh-24px)] overflow-y-auto overscroll-contain bg-[var(--cream)] border border-[var(--beige)] rounded-[var(--radius-lg)] p-4 focus:outline-none`}
      >
        <div className="flex items-center justify-between gap-2 mb-3">
          <h2 id={titleId} className="section-title">
            {title}
          </h2>
          <IconButton
            size="sm"
            variant="beige"
            onClick={onClose}
            aria-label="Tutup dialog"
            className="touch-expand"
          >
            <X size={15} strokeWidth={2} aria-hidden="true" />
          </IconButton>
        </div>
        {children}
      </div>
    </div>,
    document.body
  );
}

interface ModalFooterProps {
  children: ReactNode;
  stack?: boolean;
  className?: string;
}

/** Footer modal standar yang menempel rapi di bawah panel dialog. */
export function ModalFooter({
  children,
  stack = false,
  className = '',
}: ModalFooterProps) {
  return (
    <div
      className={`sticky -bottom-4 -mb-4 bg-[var(--cream)] pt-3 pb-4 border-t border-[var(--beige)] mt-4 ${
        stack
          ? 'flex flex-col gap-2'
          : 'flex items-center justify-end gap-2'
      } ${className}`.trim()}
    >
      {children}
    </div>
  );
}
