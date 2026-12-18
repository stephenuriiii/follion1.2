import {
  forwardRef,
  useEffect,
  useRef,
  type ChangeEvent,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import { ChevronDown, Search, X } from 'lucide-react';

interface FieldProps {
  id?: string;
  label: string;
  required?: boolean;
  hint?: string;
  error?: string | null;
  className?: string;
  children: ReactNode;
}

export function Field({
  id,
  label,
  required = false,
  hint,
  error,
  className = '',
  children,
}: FieldProps) {
  return (
    <div className={className}>
      <label
        htmlFor={id}
        className="block text-xs font-semibold text-[var(--ink)] mb-1"
      >
        {label}
        {required ? ' *' : ''}
      </label>
      {children}
      {hint ? (
        <p className="text-[11px] text-[var(--ink-70)] mt-1 m-0 leading-relaxed">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p
          role="alert"
          className="text-xs font-semibold text-[var(--ink)] mt-1 m-0"
        >
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Input teks/angka ringkas tinggi 36px (16px di iOS untuk mencegah auto-zoom). */
export const Input = forwardRef<
  HTMLInputElement,
  InputHTMLAttributes<HTMLInputElement>
>(function Input({ className = '', ...rest }, ref) {
  return <input ref={ref} className={`field-input ${className}`.trim()} {...rest} />;
});

/** Textarea ringkas tinggi awal 72px yang tumbuh otomatis mengikuti isi teks. */
export const Textarea = forwardRef<
  HTMLTextAreaElement,
  TextareaHTMLAttributes<HTMLTextAreaElement>
>(function Textarea({ className = '', value, rows = 3, onChange, ...rest }, ref) {
  const internalRef = useRef<HTMLTextAreaElement | null>(null);

  function syncHeight(el: HTMLTextAreaElement | null) {
    if (!el) return;
    el.style.height = 'auto';
    const nextHeight = Math.min(Math.max(el.scrollHeight, 72), 220);
    el.style.height = `${nextHeight}px`;
  }

  useEffect(() => {
    syncHeight(internalRef.current);
  }, [value]);

  return (
    <textarea
      ref={(node) => {
        internalRef.current = node;
        if (typeof ref === 'function') ref(node);
        else if (ref) ref.current = node;
      }}
      rows={rows}
      value={value}
      onChange={(e) => {
        syncHeight(e.currentTarget);
        onChange?.(e);
      }}
      className={`field-input ${className}`.trim()}
      {...rest}
    />
  );
});

interface SearchInputProps {
  id: string;
  label: string;
  value: string;
  onChange: (nextValue: string) => void;
  onClear?: () => void;
  placeholder?: string;
  className?: string;
}

export const SearchInput = forwardRef<HTMLInputElement, SearchInputProps>(
  function SearchInput(
    {
      id,
      label,
      value,
      onChange,
      onClear,
      placeholder = 'Cari...',
      className = '',
    },
    ref
  ) {
    const hasValue = value.length > 0;
    return (
      <div className={`relative ${className}`}>
        <Search
          size={15}
          strokeWidth={2}
          aria-hidden="true"
          className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--ink-70)] pointer-events-none"
        />
        <label htmlFor={id} className="sr-only">
          {label}
        </label>
        <input
          ref={ref}
          id={id}
          type="search"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className={`field-search-input ${hasValue ? 'has-clear' : ''}`}
        />
        {hasValue ? (
          <button
            type="button"
            onClick={() => {
              onChange('');
              onClear?.();
            }}
            aria-label="Hapus pencarian"
            className="touch-expand absolute right-1 top-1/2 -translate-y-1/2 w-7 h-7 inline-flex items-center justify-center rounded-[var(--radius-sm)] bg-transparent border-0 text-[var(--ink-70)] hover:text-[var(--ink)] cursor-pointer"
          >
            <X size={14} strokeWidth={2} aria-hidden="true" />
          </button>
        ) : null}
      </div>
    );
  }
);

interface SelectFieldProps extends SelectHTMLAttributes<HTMLSelectElement> {
  id: string;
  value: string;
  onChange: (event: ChangeEvent<HTMLSelectElement>) => void;
  disabled?: boolean;
  className?: string;
  children: ReactNode;
}

export function SelectField({
  id,
  value,
  onChange,
  disabled = false,
  className = '',
  children,
  ...rest
}: SelectFieldProps) {
  return (
    <div className={`field ${className}`}>
      <select
        id={id}
        value={value}
        onChange={onChange}
        disabled={disabled}
        className="appearance-none"
        style={{ WebkitAppearance: 'none', appearance: 'none' }}
        {...rest}
      >
        {children}
      </select>
      <ChevronDown
        size={15}
        strokeWidth={2}
        aria-hidden="true"
        className="field-chevron"
      />
    </div>
  );
}

export const Select = SelectField;

interface DateFieldProps {
  id: string;
  value: string;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
  disabled?: boolean;
  className?: string;
  min?: string;
  max?: string;
}

export function DateField({
  id,
  value,
  onChange,
  disabled = false,
  className = '',
  min,
  max,
}: DateFieldProps) {
  return (
    <div className={`field ${className}`}>
      <input
        id={id}
        type="date"
        value={value}
        onChange={onChange}
        disabled={disabled}
        min={min}
        max={max}
        onClick={(event) => {
          try {
            const input = event.currentTarget as HTMLInputElement & {
              showPicker?: () => void;
            };
            input.showPicker?.();
          } catch {
            // Abaikan jika peramban tidak mengizinkan showPicker secara programatik
          }
        }}
      />
      <ChevronDown
        size={15}
        strokeWidth={2}
        aria-hidden="true"
        className="field-chevron"
      />
    </div>
  );
}
