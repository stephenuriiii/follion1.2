import { useEffect, useState } from 'react';
import { User } from 'lucide-react';

export type AvatarSize = 24 | 40 | 44 | 56 | 64 | 104;

interface AvatarProps {
  name?: string | null;
  avatarUrl?: string | null;
  size: AvatarSize;
  className?: string;
}

const SIZE_CLASSES: Record<AvatarSize, string> = {
  24: 'w-6 h-6 text-xs',
  40: 'w-10 h-10 text-sm',
  44: 'w-11 h-11 text-sm',
  56: 'w-14 h-14 text-xl font-serif',
  64: 'w-16 h-16 text-2xl font-serif',
  104: 'w-[104px] h-[104px] text-4xl font-serif',
};

const ICON_SIZES: Record<AvatarSize, number> = {
  24: 14,
  40: 18,
  44: 18,
  56: 24,
  64: 26,
  104: 44,
};

export function Avatar({
  name,
  avatarUrl,
  size,
  className = '',
}: AvatarProps) {
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [avatarUrl]);

  const trimmed = (name ?? '').trim();
  const initial = trimmed ? trimmed.charAt(0).toUpperCase() : '';
  const sizeClass = SIZE_CLASSES[size];

  if (avatarUrl && !imgError) {
    return (
      <span
        className={`inline-flex items-center justify-center rounded-full overflow-hidden shrink-0 bg-[var(--beige)] border border-[var(--beige)] ${sizeClass} ${className}`}
      >
        <img
          key={avatarUrl}
          src={avatarUrl}
          alt={trimmed ? `Foto profil ${trimmed}` : 'Foto profil'}
          width={size}
          height={size}
          onLoad={(e) => {
            if (e.currentTarget.naturalWidth <= 0) {
              console.warn('Foto profil berdimensi nol.');
              setImgError(true);
            }
          }}
          onError={() => {
            console.warn('Gagal menampilkan foto profil.');
            setImgError(true);
          }}
          className="w-full h-full object-cover block"
        />
      </span>
    );
  }

  return (
    <span
      aria-hidden="true"
      className={`inline-flex items-center justify-center rounded-full overflow-hidden shrink-0 bg-[var(--beige)] text-[var(--ink)] font-bold select-none ${sizeClass} ${className}`}
    >
      {initial ? (
        initial
      ) : (
        <User size={ICON_SIZES[size]} strokeWidth={1.8} aria-hidden="true" />
      )}
    </span>
  );
}
