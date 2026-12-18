import type { BookStatus } from '../types';
import { STATUS_LABELS } from '../utils/bookHelpers';

interface StatusBadgeProps {
  status: BookStatus;
  className?: string;
}

const STATUS_STYLE_CLASS: Record<BookStatus, string> = {
  want: 'bg-[var(--beige)] text-[var(--ink)] border border-transparent',
  reading: 'bg-[var(--terracotta)] text-[var(--ink)] border border-transparent',
  paused: 'bg-transparent text-[var(--ink)] border border-[var(--ink)]',
  read: 'bg-[var(--ink)] text-[var(--cream)] border border-[var(--ink)]',
};

export function StatusBadge({ status, className = '' }: StatusBadgeProps) {
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded-[var(--radius-sm)] text-[11px] font-semibold leading-tight whitespace-nowrap ${STATUS_STYLE_CLASS[status]} ${className}`}
    >
      {STATUS_LABELS[status]}
    </span>
  );
}
