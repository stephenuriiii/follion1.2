import { useId, useState, type ChangeEvent } from 'react';
import {
  blobToDataUrl,
  compressAvatar,
  ImageValidationError,
} from '../utils/imageHelpers';
import { beginBusyOperation, endBusyOperation } from '../utils/pwa';
import { Avatar } from './Avatar';
import { ConfirmDialog } from './ConfirmDialog';
import { Button } from './UI';

interface AvatarPickerProps {
  name?: string;
  subtitle?: string;
  avatarUrl: string | null;
  size?: 56 | 64 | 104;
  busy?: boolean;
  onSelectBlob: (blob: Blob) => Promise<void> | void;
  onRemove?: () => Promise<void> | void;
  confirmBeforeRemove?: boolean;
}

export function AvatarPicker({
  name,
  subtitle,
  avatarUrl,
  size = 56,
  busy = false,
  onSelectBlob,
  onRemove,
  confirmBeforeRemove = true,
}: AvatarPickerProps) {
  const inputId = useId();
  const [processing, setProcessing] = useState(false);
  const [optimisticUrl, setOptimisticUrl] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const isDisabled = busy || processing;
  const trimmedName = (name ?? '').trim();
  const displayedAvatarUrl = optimisticUrl ?? avatarUrl;

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setProcessing(true);
    setErrorMsg(null);
    beginBusyOperation();
    try {
      const blob = await compressAvatar(file);
      const previewDataUrl = await blobToDataUrl(blob);
      setOptimisticUrl(previewDataUrl);
      await onSelectBlob(blob);
    } catch (err) {
      if (err instanceof ImageValidationError) {
        setErrorMsg(err.message);
      } else if (err instanceof Error && err.message) {
        setErrorMsg(err.message);
      } else {
        setErrorMsg('Gambar tidak bisa diproses, coba JPG atau PNG lain.');
      }
    } finally {
      setOptimisticUrl(null);
      setProcessing(false);
      endBusyOperation();
    }
  }

  async function runRemove() {
    if (!onRemove) return;
    setProcessing(true);
    setErrorMsg(null);
    beginBusyOperation();
    try {
      await onRemove();
      setConfirmOpen(false);
    } catch (err) {
      setErrorMsg(
        err instanceof Error && err.message
          ? err.message
          : 'Gagal menghapus foto profil.'
      );
      setConfirmOpen(false);
    } finally {
      setProcessing(false);
      endBusyOperation();
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-3">
        <Avatar name={name} avatarUrl={displayedAvatarUrl} size={size} />

        <div className="min-w-0 flex-1 space-y-1.5">
          {trimmedName || subtitle ? (
            <div className="min-w-0">
              {trimmedName ? (
                <p className="font-serif text-sm font-bold text-[var(--ink)] m-0 truncate">
                  {trimmedName}
                </p>
              ) : null}
              {subtitle ? (
                <p className="text-[11px] text-[var(--ink-70)] m-0 truncate">
                  {subtitle}
                </p>
              ) : null}
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            <label
              htmlFor={inputId}
              className={`btn-secondary btn-sm ${
                isDisabled
                  ? 'bg-[var(--beige)] text-[var(--ink-70)] pointer-events-none'
                  : 'cursor-pointer'
              }`}
            >
              <span>
                {processing
                  ? 'Memproses...'
                  : displayedAvatarUrl
                    ? 'Ubah foto'
                    : 'Tambah foto'}
              </span>
            </label>
            <input
              id={inputId}
              type="file"
              accept="image/*"
              onChange={(e) => void handleFileChange(e)}
              disabled={isDisabled}
              className="sr-only"
            />

            {displayedAvatarUrl && onRemove ? (
              <Button
                variant="outline"
                size="sm"
                disabled={isDisabled}
                onClick={() => {
                  if (confirmBeforeRemove) {
                    setConfirmOpen(true);
                  } else {
                    void runRemove();
                  }
                }}
              >
                Hapus foto
              </Button>
            ) : null}

            {processing ? (
              <span
                role="status"
                aria-live="polite"
                className="text-[11px] font-semibold text-[var(--ink-70)]"
              >
                Memproses...
              </span>
            ) : null}
          </div>
        </div>
      </div>

      {errorMsg ? (
        <p role="alert" className="alert-banner-terracotta m-0 font-semibold">
          {errorMsg}
        </p>
      ) : null}

      {confirmBeforeRemove ? (
        <ConfirmDialog
          open={confirmOpen}
          title="Hapus Foto Profil"
          message="Hapus foto profil saat ini dan kembalikan ke inisial nama?"
          confirmLabel="Hapus Foto"
          cancelLabel="Batal"
          destructive
          busy={processing}
          onConfirm={() => void runRemove()}
          onCancel={() => setConfirmOpen(false)}
        />
      ) : null}
    </div>
  );
}
