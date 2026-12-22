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
import { blobToDataUrl } from '../utils/imageHelpers';

interface CoverImageProps {
  bookId: string;
  title: string;
  blob?: Blob | null;
  imageVersion?: number;
  updatedAt?: string;
  refreshKey?: string | number;
  lazy?: boolean;
  className?: string;
  size?: 'sm' | 'md' | 'lg';
}

export function CoverImage({
  bookId,
  title,
  blob,
  imageVersion,
  updatedAt,
  refreshKey,
  lazy = false,
  className = '',
  size = 'md',
}: CoverImageProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const warnedSrcRef = useRef<string | null>(null);
  const [inView, setInView] = useState(
    () => !lazy || typeof IntersectionObserver === 'undefined'
  );
  const [imageSrc, setImageSrc] = useState<string | null>(null);
  const [imgError, setImgError] = useState(false);
  const coversVersion = useStoreVersion('covers');

  // Hanya pakai IntersectionObserver untuk kartu pada daftar panjang
  useEffect(() => {
    if (!lazy || blob !== undefined) {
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
      { rootMargin: '300px' }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [bookId, blob, lazy]);

  useEffect(() => {
    let cancelled = false;

    if (blob !== undefined) {
      if (!blob || blob.size <= 0) {
        setImageSrc(null);
        setImgError(false);
        return;
      }
      void blobToDataUrl(blob)
        .then((dataUrl) => {
          if (!cancelled) {
            setImgError(false);
            setImageSrc(dataUrl);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setImageSrc(null);
          }
        });
      return () => {
        cancelled = true;
      };
    }

    if (!inView) return;

    const versionKey = `v${imageVersion ?? 0}:${updatedAt ?? ''}:${refreshKey ?? ''}:${coversVersion}`;

    void acquireCachedBlobUrl(bookId, versionKey, () => getCover(bookId)).then(
      (url) => {
        if (!cancelled) {
          setImgError(false);
          setImageSrc(url);
        }
      }
    );

    return () => {
      cancelled = true;
      releaseCachedBlobUrl(bookId, versionKey);
    };
  }, [bookId, blob, imageVersion, updatedAt, refreshKey, coversVersion, inView]);

  useEffect(() => {
    setImgError(false);
  }, [imageSrc]);

  const colors = getCoverPlaceholderColors(title);
  const initials = getTitleInitials(title);
  const initialSizeClass =
    size === 'sm' ? 'text-xs' : size === 'lg' ? 'text-2xl' : 'text-lg';
  const showImage = Boolean(imageSrc) && !imgError;

  function reportBrokenImage(reason: string): void {
    if (imageSrc && warnedSrcRef.current !== imageSrc) {
      warnedSrcRef.current = imageSrc;
      console.warn(reason, bookId);
    }
    setImgError(true);
  }

  return (
    <div
      ref={containerRef}
      className={`relative overflow-hidden rounded-[var(--radius-sm)] aspect-[2/3] ${className}`}
    >
      <div
        aria-label={showImage ? undefined : `Sampul ${title} tanpa gambar`}
        aria-hidden={showImage ? true : undefined}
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

      {showImage && imageSrc ? (
        <img
          key={imageSrc}
          src={imageSrc}
          alt={`Sampul ${title}`}
          onLoad={(e) => {
            if (e.currentTarget.naturalWidth <= 0) {
              reportBrokenImage('Gambar sampul berdimensi nol:');
            }
          }}
          onError={() => {
            reportBrokenImage('Gagal menampilkan gambar sampul:');
          }}
          className="absolute inset-0 w-full h-full object-cover border border-[var(--beige)] rounded-[var(--radius-sm)] block"
        />
      ) : null}
    </div>
  );
}
