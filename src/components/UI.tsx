import type { ButtonHTMLAttributes, ReactNode } from 'react';

export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'outline' | 'cream';
export type ButtonSize = 'md' | 'sm';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
  children: ReactNode;
}

const VARIANT_CLASS: Record<ButtonVariant, string> = {
  primary: 'btn-primary',
  secondary: 'btn-secondary',
  danger: 'btn-danger',
  outline: 'btn-outline',
  cream: 'btn-cream',
};

/** Tombol aksi bersama dengan skala tinggi 36px (md) dan 32px (sm). */
export function Button({
  variant = 'primary',
  size = 'md',
  fullWidth = false,
  type = 'button',
  className = '',
  children,
  ...rest
}: ButtonProps) {
  const sizeClass = size === 'sm' ? 'btn-sm' : '';
  const widthClass = fullWidth ? 'w-full' : '';
  return (
    <button
      type={type}
      className={`${VARIANT_CLASS[variant]} ${sizeClass} ${widthClass} ${className}`.trim()}
      {...rest}
    >
      {children}
    </button>
  );
}

type IconButtonVariant = 'surface' | 'beige' | 'outline' | 'terracotta';

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  size?: 'sm' | 'md';
  variant?: IconButtonVariant;
  rounded?: 'control' | 'full';
  'aria-label': string;
  children: ReactNode;
}

const ICON_VARIANT_CLASS: Record<IconButtonVariant, string> = {
  surface:
    'bg-[var(--card-surface)] border border-[var(--warm-border)] text-[var(--ink)] hover:bg-[var(--beige)] active:bg-[var(--beige-pressed)]',
  beige:
    'bg-[var(--cream)] border border-[var(--beige)] text-[var(--ink)] hover:bg-[var(--beige)]',
  outline:
    'bg-transparent border border-[var(--ink-50)] text-[var(--ink)] hover:bg-[var(--beige)]',
  terracotta:
    'bg-[var(--terracotta)] border border-[var(--ink)] text-[var(--ink)]',
};

/** Tombol ikon kotak/bulat bersama berukuran 32px (sm) atau 36px (md). */
export function IconButton({
  size = 'sm',
  variant = 'beige',
  rounded = 'control',
  type = 'button',
  className = '',
  children,
  ...rest
}: IconButtonProps) {
  const sizeClass = size === 'md' ? 'btn-icon btn-icon-lg' : 'btn-icon';
  const radiusClass =
    rounded === 'full' ? 'rounded-full' : 'rounded-[var(--radius-control)]';

  return (
    <button
      type={type}
      className={`${sizeClass} ${radiusClass} ${ICON_VARIANT_CLASS[variant]} shrink-0 ${className}`.trim()}
      {...rest}
    >
      {children}
    </button>
  );
}

type CardPadding = 'none' | 'sm' | 'md';
type CardTone = 'cream' | 'ink' | 'beige' | 'terracotta-soft';

interface CardProps {
  padding?: CardPadding;
  tone?: CardTone;
  borderTone?: 'default' | 'terracotta' | 'warm';
  as?: 'div' | 'article' | 'section';
  className?: string;
  children: ReactNode;
  'data-surface'?: string;
}

const PAD_CLASS: Record<CardPadding, string> = {
  none: 'p-0',
  sm: 'p-3',
  md: 'p-[var(--card-pad)]',
};

const TONE_CLASS: Record<CardTone, string> = {
  cream: 'bg-[var(--cream)] text-[var(--ink)]',
  ink: 'bg-[var(--ink)] text-[var(--cream)]',
  beige: 'bg-[var(--beige)]/45 text-[var(--ink)]',
  'terracotta-soft': 'bg-[var(--terracotta-soft)] text-[var(--on-terracotta-soft)]',
};

const BORDER_CLASS: Record<'default' | 'terracotta' | 'warm', string> = {
  default: 'border-[var(--beige)]',
  terracotta: 'border-[var(--terracotta)]',
  warm: 'border-[var(--warm-border)]',
};

/** Kartu wadah bersama dengan radius 14px dan padding standar 14px. */
export function Card({
  padding = 'md',
  tone = 'cream',
  borderTone = 'default',
  as: Tag = 'div',
  className = '',
  children,
  ...rest
}: CardProps) {
  return (
    <Tag
      className={`border rounded-[var(--radius-md)] ${PAD_CLASS[padding]} ${TONE_CLASS[tone]} ${BORDER_CLASS[borderTone]} ${className}`.trim()}
      {...rest}
    >
      {children}
    </Tag>
  );
}

interface EmptyStateProps {
  message: string;
  description?: string;
  action?: ReactNode;
  longText?: boolean;
  className?: string;
}

/** Keadaan kosong standar: jarak teks ke aksi 12px (16px bila teks 3 baris atau lebih). */
export function EmptyState({
  message,
  description,
  action,
  longText,
  className = '',
}: EmptyStateProps) {
  const combinedLength = message.length + (description?.length ?? 0);
  const isLong = longText ?? combinedLength >= 90;
  const gapClass = isLong ? 'gap-4' : 'gap-3';

  return (
    <Card
      className={`text-center py-5 px-4 flex flex-col items-center ${gapClass} ${className}`.trim()}
    >
      <div className="space-y-1 max-w-sm">
        <p className="text-[13px] font-medium text-[var(--ink-70)] m-0 leading-relaxed">
          {message}
        </p>
        {description ? (
          <p className="text-xs text-[var(--ink-70)] m-0 leading-relaxed">
            {description}
          </p>
        ) : null}
      </div>
      {action ? <div className="flex flex-wrap justify-center gap-2">{action}</div> : null}
    </Card>
  );
}

interface DescriptionActionProps {
  description: string;
  longText?: boolean;
  children: ReactNode;
  className?: string;
}

/** Pola deskripsi + tombol aksi sejajar kiri dengan jarak tetap 12px atau 16px (teks panjang). */
export function DescriptionAction({
  description,
  longText,
  children,
  className = '',
}: DescriptionActionProps) {
  const isLong = longText ?? description.length >= 85;
  const marginClass = isLong ? 'mt-4' : 'mt-3';

  return (
    <div className={className}>
      <p className="text-xs text-[var(--ink-70)] m-0 leading-relaxed">
        {description}
      </p>
      <div className={`flex flex-wrap items-center gap-2 ${marginClass}`}>
        {children}
      </div>
    </div>
  );
}
