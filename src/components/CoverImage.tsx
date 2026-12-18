import { useEffect, useRef, useState } from 'react';
import { getCover } from '../db/indexedDB';
import { useStoreVersion } from '../db/dbEvents';
import {
  acquireCachedBlobUrl,
  releaseCachedBlobUrl,
} from '../utils/blobUrlCache';
import {
  getCoverPlaceholderColors,
  getTitleInitials,
} from '../utils/bookHelpers';
import {
  createManagedObjectUrl,
  revokeManagedObjectUrl,
} from '../utils/imageHelpers';

interface CoverImageProps {
  bookId: string;
  title: string;
  blob?: Blob | null;
  updatedAt?: string;
  refreshKey?: string | number;
  className?: string;
  size?: 'sm' | 'md' | 'lg';
}

export function CoverImage({
  bookId,
  title,
  blob,
  updatedAt,
  refreshKey,
  className = '',
  size = 'md',
}: CoverImageProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [inView, setInView] = useState(
    () => typeof IntersectionObserver === 'undefined'
  );
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const coversVersion = useStoreVersion('covers');

  // Hanya baca blob sampul dari IndexedDB saat kartu mendekati atau masuk viewport
  useEffect(() => {
    if (blob !== undefined) {
      setInView(true);
      return;
    }
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setInView(true);
            observer.disconnect();
            break;
          }
        }
      },
      { rootMargin: '200px' }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [bookId, blob]);

  useEffect(() => {
    if (blob !== undefined) {
      if (!blob) {
        setObjectUrl(null);
        return;
      }
      const createdUrl = createManagedObjectUrl(blob);
      setObjectUrl(createdUrl);
      return () => {
        revokeManagedObjectUrl(createdUrl);
      };
    }

    if (!inView) return;

    let cancelled = false;
    const versionKey = `${updatedAt ?? ''}:${refreshKey ?? ''}:${coversVersion}`;

    void acquireCachedBlobUrl(bookId, versionKey, () => getCover(bookId)).then(
      (url) => {
        if (!cancelled) {
          setObjectUrl(url);
        }
      }
    );

    return () => {
      cancelled = true;
      releaseCachedBlobUrl(bookId, versionKey);
    };
  }, [bookId, blob, updatedAt, refreshKey, coversVersion, inView]);

  const colors = getCoverPlaceholderColors(title);
  const initials = getTitleInitials(title);
  const initialSizeClass =
    size === 'sm' ? 'text-xs' : size === 'lg' ? 'text-2xl' : 'text-lg';

  return (
    <div
      ref={containerRef}
      className={`relative overflow-hidden rounded-[var(--radius-sm)] ${className}`}
    >
      {objectUrl ? (
        <img
          src={objectUrl}
          alt={`Sampul ${title}`}
          loading="lazy"
          className="w-full h-full object-cover bg-[var(--beige)] border border-[var(--beige)] rounded-[var(--radius-sm)] block"
        />
      ) : (
        <div
          aria-label={`Sampul ${title} tanpa gambar`}
          style={{
            backgroundColor: colors.bg,
            color: colors.text,
            borderColor: colors.border,
          }}
          className="w-full h-full flex flex-col items-center justify-center p-2 text-center border rounded-[var(--radius-sm)] select-none overflow-hidden"
        >
          <span
            className={`font-serif font-bold tracking-tight leading-none ${initialSizeClass}`}
          >
            {initials}
          </span>
          {size !== 'sm' ? (
            <span className="mt-1.5 text-[11px] font-medium leading-tight line-clamp-2 break-words">
              {title || 'Tanpa Judul'}
            </span>
          ) : null}
        </div>
      )}
    </div>
  );
}
