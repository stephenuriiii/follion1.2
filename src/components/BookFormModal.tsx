import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { ChevronDown, ChevronUp, FileText, Trash2, Upload } from 'lucide-react';
import type { Book, BookPdfMeta, BookStatus } from '../types';
import {
  DatabaseError,
  getCover,
  getPdfMeta,
  getProgressLogsByBook,
  saveBookWithCoverAtomic,
  type CoverWriteAction,
  type PdfWriteAction,
} from '../db/indexedDB';
import {
  applyManualStatusChange,
  checkManualStatusChange,
  createId,
  recalculateBookForTotalPages,
  STATUS_LABELS,
} from '../utils/bookHelpers';
import { isValidYmd, today } from '../utils/dateHelpers';
import { getStoreVersion } from '../db/dbEvents';
import {
  invalidateBlobCacheForId,
  primeCachedBlobUrl,
} from '../utils/blobUrlCache';
import {
  blobToDataUrl,
  compressCoverImage,
  ImageValidationError,
} from '../utils/imageHelpers';
import { beginBusyOperation, endBusyOperation } from '../utils/pwa';
import {
  formatPdfSizeId,
  inspectPdfAndExtractCover,
  PdfValidationError,
} from '../utils/pdfHelpers';
import { ConfirmDialog } from './ConfirmDialog';
import { DateField, Field, Input, Select, Textarea } from './FormFields';
import { Modal, ModalFooter } from './Modal';
import { Button } from './UI';

interface BookFormModalProps {
  open: boolean;
  book?: Book | null;
  onClose: () => void;
  onSaved: (savedBook: Book) => void;
}

const STATUS_LIST: readonly BookStatus[] = ['want', 'reading', 'paused', 'read'];

export function BookFormModal({
  open,
  book,
  onClose,
  onSaved,
}: BookFormModalProps) {
  const isEditing = Boolean(book);

  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [totalPagesInput, setTotalPagesInput] = useState('');
  const [genre, setGenre] = useState('');
  const [status, setStatus] = useState<BookStatus>('want');
  const [rating, setRating] = useState<number | null>(null);
  const [startedAt, setStartedAt] = useState('');
  const [finishedAt, setFinishedAt] = useState('');
  const [synopsis, setSynopsis] = useState('');
  const [publisher, setPublisher] = useState('');
  const [yearInput, setYearInput] = useState('');
  const [isbn, setIsbn] = useState('');
  const [showExtra, setShowExtra] = useState(false);

  const [coverPreviewUrl, setCoverPreviewUrl] = useState<string | null>(null);
  const [newCoverBlob, setNewCoverBlob] = useState<Blob | null>(null);
  const [coverRemoved, setCoverRemoved] = useState(false);
  const [coverProcessing, setCoverProcessing] = useState(false);

  const [existingPdfMeta, setExistingPdfMeta] = useState<BookPdfMeta | null>(null);
  const [newPdfFile, setNewPdfFile] = useState<File | null>(null);
  const [newPdfTotalPages, setNewPdfTotalPages] = useState<number>(0);
  const [pdfRemoved, setPdfRemoved] = useState(false);
  const [pdfProcessing, setPdfProcessing] = useState(false);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [pendingConfirm, setPendingConfirm] = useState<{
    message: string;
    fillFullProgress: boolean;
  } | null>(null);

  useEffect(() => {
    if (!open) return;

    let cancelled = false;

    setTitle(book?.title ?? '');
    setAuthor(book?.author ?? '');
    setTotalPagesInput(book?.totalPages != null ? String(book.totalPages) : '');
    setGenre(book?.genre ?? '');
    setStatus(book?.status ?? 'want');
    setRating(book?.rating ?? null);
    setStartedAt(book?.startedAt ?? '');
    setFinishedAt(book?.finishedAt ?? '');
    setSynopsis(book?.synopsis ?? '');
    setPublisher(book?.publisher ?? '');
    setYearInput(book?.year != null ? String(book.year) : '');
    setIsbn(book?.isbn ?? '');
    setShowExtra(Boolean(book?.publisher || book?.year || book?.isbn));

    setNewCoverBlob(null);
    setCoverRemoved(false);
    setCoverPreviewUrl(null);
    setExistingPdfMeta(null);
    setNewPdfFile(null);
    setNewPdfTotalPages(0);
    setPdfRemoved(false);
    setErrorMsg(null);
    setPendingConfirm(null);

    if (book) {
      void getCover(book.id).then((blob) => {
        if (cancelled || !blob || blob.size <= 0) return;
        void blobToDataUrl(blob)
          .then((dataUrl) => {
            if (!cancelled) {
              setCoverPreviewUrl(dataUrl);
            }
          })
          .catch(() => {
            // Abaikan pratinjau jika blob rusak
          });
      });
      void getPdfMeta(book.id).then((meta) => {
        if (cancelled) return;
        setExistingPdfMeta(meta);
      });
    }

    return () => {
      cancelled = true;
    };
  }, [open, book]);

  async function handleCoverChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setCoverProcessing(true);
    setErrorMsg(null);
    beginBusyOperation();
    try {
      const compressed = await compressCoverImage(file);
      const previewUrl = await blobToDataUrl(compressed);
      setNewCoverBlob(compressed);
      setCoverRemoved(false);
      setCoverPreviewUrl(previewUrl);
    } catch (err) {
      if (err instanceof ImageValidationError) {
        setErrorMsg(err.message);
      } else {
        setErrorMsg('Gambar tidak bisa diproses, coba JPG atau PNG lain.');
      }
    } finally {
      setCoverProcessing(false);
      endBusyOperation();
    }
  }

  function handleRemoveCover() {
    setNewCoverBlob(null);
    setCoverRemoved(true);
    setCoverPreviewUrl(null);
  }

  async function handlePdfChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setPdfProcessing(true);
    setErrorMsg(null);
    beginBusyOperation();
    try {
      const { totalPages, coverBlob } = await inspectPdfAndExtractCover(file);
      const previewUrl = await blobToDataUrl(coverBlob);
      setNewPdfFile(file);
      setNewPdfTotalPages(totalPages);
      setPdfRemoved(false);
      setNewCoverBlob(coverBlob);
      setCoverRemoved(false);
      setCoverPreviewUrl(previewUrl);
      if (!totalPagesInput.trim()) {
        setTotalPagesInput(String(totalPages));
      }
    } catch (err) {
      if (err instanceof PdfValidationError) {
        setErrorMsg(err.message);
      } else if (err instanceof Error && err.message) {
        setErrorMsg(err.message);
      } else {
        setErrorMsg('Gagal memproses berkas PDF.');
      }
    } finally {
      setPdfProcessing(false);
      endBusyOperation();
    }
  }

  function handleRemovePdf() {
    setNewPdfFile(null);
    setNewPdfTotalPages(0);
    setPdfRemoved(true);
  }

  function handleStatusSelect(nextStatus: BookStatus) {
    setStatus(nextStatus);
    const todayDate = today();
    if (nextStatus === 'reading' && !startedAt) {
      setStartedAt(todayDate);
    }
    if (nextStatus === 'read') {
      if (!startedAt) setStartedAt(todayDate);
      if (!finishedAt) setFinishedAt(todayDate);
    }
  }

  function validateInputs(): {
    ok: true;
    totalPages: number | null;
    year: number | null;
  } | { ok: false; message: string } {
    if (!title.trim()) {
      return { ok: false, message: 'Judul buku wajib diisi.' };
    }

    let totalPages: number | null = null;
    if (totalPagesInput.trim()) {
      const parsed = Number(totalPagesInput.trim());
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 99999) {
        return {
          ok: false,
          message: 'Jumlah halaman harus berupa angka bulat minimal 1.',
        };
      }
      totalPages = parsed;
    }

    let year: number | null = null;
    if (yearInput.trim()) {
      const parsedYear = Number(yearInput.trim());
      if (!Number.isInteger(parsedYear) || parsedYear < 1000 || parsedYear > 2100) {
        return { ok: false, message: 'Tahun terbit tidak valid (1000 sampai 2100).' };
      }
      year = parsedYear;
    }

    if (startedAt && !isValidYmd(startedAt)) {
      return { ok: false, message: 'Tanggal mulai tidak valid.' };
    }
    if (finishedAt && !isValidYmd(finishedAt)) {
      return { ok: false, message: 'Tanggal selesai tidak valid.' };
    }

    return { ok: true, totalPages, year };
  }

  async function persistBook(fillFullProgress: boolean) {
    const validated = validateInputs();
    if (!validated.ok) {
      setErrorMsg(validated.message);
      return;
    }

    setSaving(true);
    setErrorMsg(null);
    beginBusyOperation();

    try {
      const nowIso = new Date().toISOString();
      const nextImageVersion =
        newCoverBlob || coverRemoved
          ? (book?.imageVersion ?? 0) + 1
          : (book?.imageVersion ?? 0);
      const nextHasPdf = newPdfFile
        ? true
        : pdfRemoved
          ? false
          : Boolean(existingPdfMeta || book?.hasPdf);
      const nextPdfFileName = newPdfFile
        ? newPdfFile.name
        : pdfRemoved
          ? null
          : existingPdfMeta?.fileName ?? book?.pdfFileName ?? null;
      const nextPdfSizeBytes = newPdfFile
        ? newPdfFile.size
        : pdfRemoved
          ? null
          : existingPdfMeta?.sizeBytes ?? book?.pdfSizeBytes ?? null;

      const baseBook: Book = book
        ? {
            ...book,
            title: title.trim(),
            author: author.trim(),
            genre: genre.trim(),
            publisher: publisher.trim(),
            year: validated.year,
            isbn: isbn.trim(),
            synopsis: synopsis.trim(),
            rating: status === 'read' ? rating : null,
            startedAt: startedAt || null,
            finishedAt: finishedAt || null,
            hasPdf: nextHasPdf,
            pdfFileName: nextPdfFileName,
            pdfSizeBytes: nextPdfSizeBytes,
            imageVersion: nextImageVersion,
            updatedAt: nowIso,
          }
        : {
            id: createId('bk'),
            title: title.trim(),
            author: author.trim(),
            totalPages: validated.totalPages,
            genre: genre.trim(),
            publisher: publisher.trim(),
            year: validated.year,
            isbn: isbn.trim(),
            synopsis: synopsis.trim(),
            status,
            currentPage: 0,
            percent: 0,
            rating: status === 'read' ? rating : null,
            startedAt: startedAt || null,
            finishedAt: finishedAt || null,
            hasPdf: nextHasPdf,
            pdfFileName: nextPdfFileName,
            pdfSizeBytes: nextPdfSizeBytes,
            imageVersion: nextImageVersion,
            createdAt: nowIso,
            updatedAt: nowIso,
          };

      let finalBook = baseBook;
      let updatedLogs = undefined;

      if (book && book.totalPages !== validated.totalPages) {
        const existingLogs = await getProgressLogsByBook(book.id);
        const recalc = recalculateBookForTotalPages(
          baseBook,
          existingLogs,
          validated.totalPages,
          nowIso
        );
        finalBook = recalc.book;
        updatedLogs = recalc.logs;
      }

      if (!book || book.status !== status) {
        finalBook = applyManualStatusChange(finalBook, status, {
          fillFullProgress: book ? fillFullProgress : status === 'read',
          nowIso,
        });
        if (startedAt) finalBook.startedAt = startedAt;
        if (finishedAt) finalBook.finishedAt = finishedAt;
      }

      const coverAction: CoverWriteAction = newCoverBlob
        ? { type: 'put', blob: newCoverBlob }
        : coverRemoved
          ? { type: 'delete' }
          : { type: 'keep' };

      const pdfAction: PdfWriteAction = newPdfFile
        ? {
            type: 'put',
            pdf: {
              blob: newPdfFile,
              fileName: newPdfFile.name,
              sizeBytes: newPdfFile.size,
              totalPages: newPdfTotalPages,
              updatedAt: nowIso,
            },
          }
        : pdfRemoved
          ? { type: 'delete' }
          : { type: 'keep' };

      try {
        await saveBookWithCoverAtomic(
          finalBook,
          coverAction,
          updatedLogs,
          pdfAction
        );
      } catch (writeErr) {
        invalidateBlobCacheForId(finalBook.id);
        throw writeErr;
      }

      if (newCoverBlob) {
        const versionKey = `v${finalBook.imageVersion ?? 0}:${finalBook.updatedAt}::${getStoreVersion('covers')}`;
        await primeCachedBlobUrl(finalBook.id, versionKey, newCoverBlob);
      } else if (coverRemoved) {
        invalidateBlobCacheForId(finalBook.id);
      }
      onSaved(finalBook);
    } catch (err) {
      if (err instanceof DatabaseError) {
        setErrorMsg(err.userMessage);
      } else {
        setErrorMsg('Gagal menyimpan buku. Coba lagi.');
      }
    } finally {
      setSaving(false);
      endBusyOperation();
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validated = validateInputs();
    if (!validated.ok) {
      setErrorMsg(validated.message);
      return;
    }

    if (book && book.status !== status) {
      const check = checkManualStatusChange(book, status);
      if (check.requiresConfirmation && check.confirmMessage) {
        setPendingConfirm({
          message: check.confirmMessage,
          fillFullProgress: check.confirmReason === 'fill_full_progress',
        });
        return;
      }
    }

    void persistBook(false);
  }

  return (
    <>
      <Modal
        open={open}
        title={isEditing ? 'Ubah Buku' : 'Tambah Buku'}
        onClose={onClose}
      >
        <form onSubmit={handleSubmit} noValidate className="form-stack">
          <div>
            <span className="block text-xs font-semibold text-[var(--ink)] mb-1">
              Sampul buku
            </span>
            <div className="flex items-center gap-3">
              {coverPreviewUrl ? (
                <img
                  key={coverPreviewUrl}
                  src={coverPreviewUrl}
                  alt="Pratinjau sampul"
                  onLoad={(e) => {
                    if (e.currentTarget.naturalWidth <= 0) {
                      setCoverPreviewUrl(null);
                    }
                  }}
                  onError={() => setCoverPreviewUrl(null)}
                  className="w-14 h-20 object-cover rounded-[var(--radius-sm)] border border-[var(--beige)] shrink-0"
                />
              ) : (
                <div className="w-14 h-20 flex items-center justify-center rounded-[var(--radius-sm)] border border-dashed border-[var(--ink-50)] bg-[var(--beige)] text-[11px] font-medium text-[var(--ink)] text-center px-1 shrink-0">
                  Tanpa gambar
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                <label className="btn-secondary btn-sm cursor-pointer">
                  <Upload size={14} strokeWidth={2} aria-hidden="true" />
                  <span>
                    {coverProcessing
                      ? 'Memproses...'
                      : coverPreviewUrl
                        ? 'Ganti sampul'
                        : 'Unggah sampul'}
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleCoverChange}
                    disabled={coverProcessing || pdfProcessing || saving}
                    className="sr-only"
                  />
                </label>
                {coverPreviewUrl ? (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleRemoveCover}
                    disabled={saving || pdfProcessing}
                  >
                    <Trash2 size={14} strokeWidth={2} aria-hidden="true" />
                    <span>Hapus</span>
                  </Button>
                ) : null}
                {coverProcessing ? (
                  <span
                    role="status"
                    aria-live="polite"
                    className="self-center text-[11px] font-semibold text-[var(--ink-70)]"
                  >
                    Memproses...
                  </span>
                ) : null}
              </div>
            </div>
          </div>

          <div>
            <span className="block text-xs font-semibold text-[var(--ink)] mb-1">
              Berkas PDF (opsional, maks 15 MB)
            </span>
            <div className="rounded-[var(--radius-control)] border border-[var(--beige)] bg-[var(--card-surface)] p-2.5 space-y-2">
              {newPdfFile || (!pdfRemoved && existingPdfMeta) ? (
                <div className="flex items-center justify-between gap-2 min-w-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <FileText
                      size={15}
                      strokeWidth={2}
                      className="text-[var(--terracotta-deep)] shrink-0"
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[var(--ink)] m-0 truncate">
                        {newPdfFile?.name ?? existingPdfMeta?.fileName}
                      </p>
                      <p className="text-[11px] text-[var(--ink-70)] m-0 tabular-nums">
                        {formatPdfSizeId(
                          newPdfFile?.size ?? existingPdfMeta?.sizeBytes ?? 0
                        )}
                        {' · '}
                        {newPdfFile
                          ? newPdfTotalPages
                          : existingPdfMeta?.totalPages ?? 0}{' '}
                        halaman
                      </p>
                    </div>
                  </div>
                </div>
              ) : !pdfRemoved && book?.hasPdf ? (
                <p className="text-[11px] font-semibold text-[var(--terracotta-deep)] m-0">
                  PDF perlu diunggah ulang{book.pdfFileName ? ` (${book.pdfFileName})` : ''}.
                </p>
              ) : null}

              <div className="flex flex-wrap items-center gap-2">
                <label
                  className={`btn-secondary btn-sm ${
                    pdfProcessing || saving
                      ? 'opacity-70 pointer-events-none'
                      : 'cursor-pointer'
                  }`}
                >
                  <Upload size={14} strokeWidth={2} aria-hidden="true" />
                  <span>
                    {pdfProcessing
                      ? 'Memproses PDF...'
                      : newPdfFile || (!pdfRemoved && existingPdfMeta)
                        ? 'Ganti PDF'
                        : 'Lampirkan PDF'}
                  </span>
                  <input
                    type="file"
                    accept="application/pdf,.pdf"
                    onChange={(e) => void handlePdfChange(e)}
                    disabled={pdfProcessing || saving}
                    className="sr-only"
                  />
                </label>

                {newPdfFile || (!pdfRemoved && existingPdfMeta) ? (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleRemovePdf}
                    disabled={pdfProcessing || saving}
                  >
                    <Trash2 size={14} strokeWidth={2} aria-hidden="true" />
                    <span>Hapus PDF</span>
                  </Button>
                ) : null}

                {pdfProcessing ? (
                  <span
                    role="status"
                    aria-live="polite"
                    className="text-[11px] font-semibold text-[var(--ink-70)]"
                  >
                    Memproses PDF...
                  </span>
                ) : null}
              </div>
            </div>
          </div>

          <Field id="book-title" label="Judul buku" required>
            <Input
              id="book-title"
              type="text"
              required
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                if (errorMsg) setErrorMsg(null);
              }}
              placeholder="Contoh: Bumi Manusia"
            />
          </Field>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field id="book-author" label="Penulis">
              <Input
                id="book-author"
                type="text"
                value={author}
                onChange={(e) => setAuthor(e.target.value)}
                placeholder="Nama penulis"
              />
            </Field>

            <Field id="book-pages" label="Jumlah halaman total">
              <Input
                id="book-pages"
                type="number"
                min={1}
                max={99999}
                inputMode="numeric"
                value={totalPagesInput}
                onChange={(e) => setTotalPagesInput(e.target.value)}
                placeholder="Kosongkan jika pakai persen"
              />
            </Field>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field id="book-genre" label="Genre">
              <Input
                id="book-genre"
                type="text"
                value={genre}
                onChange={(e) => setGenre(e.target.value)}
                placeholder="Fiksi, Sejarah, Sains..."
              />
            </Field>

            <Field id="book-status" label="Status">
              <Select
                id="book-status"
                value={status}
                onChange={(e) => handleStatusSelect(e.target.value as BookStatus)}
              >
                {STATUS_LIST.map((s) => (
                  <option key={s} value={s}>
                    {STATUS_LABELS[s]}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          {status === 'read' ? (
            <Field id="book-rating" label="Rating">
              <Select
                id="book-rating"
                value={rating !== null ? String(rating) : ''}
                onChange={(e) =>
                  setRating(e.target.value ? Number(e.target.value) : null)
                }
              >
                <option value="">Belum diberi rating</option>
                <option value="5">5 dari 5</option>
                <option value="4">4 dari 5</option>
                <option value="3">3 dari 5</option>
                <option value="2">2 dari 5</option>
                <option value="1">1 dari 5</option>
              </Select>
            </Field>
          ) : null}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field id="book-started" label="Tanggal mulai">
              <DateField
                id="book-started"
                value={startedAt}
                onChange={(e) => setStartedAt(e.target.value)}
              />
            </Field>

            <Field id="book-finished" label="Tanggal selesai">
              <DateField
                id="book-finished"
                value={finishedAt}
                onChange={(e) => setFinishedAt(e.target.value)}
              />
            </Field>
          </div>

          <Field id="book-synopsis" label="Ringkasan atau info singkat">
            <Textarea
              id="book-synopsis"
              rows={3}
              value={synopsis}
              onChange={(e) => setSynopsis(e.target.value)}
              placeholder="Catatan ringkas tentang isi buku..."
            />
          </Field>

          <div className="border-t border-[var(--beige)] pt-3">
            <button
              type="button"
              onClick={() => setShowExtra((prev) => !prev)}
              aria-expanded={showExtra}
              className="h-9 w-full flex items-center justify-between gap-2 px-3 rounded-[var(--radius-control)] text-xs font-semibold text-[var(--ink)] bg-[var(--beige)] hover:bg-[var(--beige-pressed)] border-0 cursor-pointer transition-colors"
            >
              <span className="text-left truncate">
                Info tambahan (penerbit, tahun, ISBN)
              </span>
              {showExtra ? (
                <ChevronUp size={16} strokeWidth={2} className="shrink-0" aria-hidden="true" />
              ) : (
                <ChevronDown size={16} strokeWidth={2} className="shrink-0" aria-hidden="true" />
              )}
            </button>

            {showExtra ? (
              <div className="mt-3 form-stack">
                <Field id="book-publisher" label="Penerbit">
                  <Input
                    id="book-publisher"
                    type="text"
                    value={publisher}
                    onChange={(e) => setPublisher(e.target.value)}
                  />
                </Field>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Field id="book-year" label="Tahun terbit">
                    <Input
                      id="book-year"
                      type="number"
                      min={1000}
                      max={2100}
                      inputMode="numeric"
                      value={yearInput}
                      onChange={(e) => setYearInput(e.target.value)}
                    />
                  </Field>
                  <Field id="book-isbn" label="ISBN">
                    <Input
                      id="book-isbn"
                      type="text"
                      value={isbn}
                      onChange={(e) => setIsbn(e.target.value)}
                    />
                  </Field>
                </div>
              </div>
            ) : null}
          </div>

          {errorMsg ? (
            <p role="alert" className="alert-banner-terracotta m-0 font-semibold">
              {errorMsg}
            </p>
          ) : null}

          <ModalFooter>
            <Button
              variant="secondary"
              onClick={onClose}
              disabled={saving || pdfProcessing}
            >
              Batal
            </Button>
            <Button
              type="submit"
              disabled={saving || coverProcessing || pdfProcessing}
            >
              {saving ? 'Menyimpan...' : 'Simpan'}
            </Button>
          </ModalFooter>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(pendingConfirm)}
        title="Konfirmasi Perubahan Status"
        message={pendingConfirm?.message ?? ''}
        confirmLabel="Ya, lanjutkan"
        cancelLabel="Batal"
        onConfirm={() => {
          const fill = pendingConfirm?.fillFullProgress ?? false;
          setPendingConfirm(null);
          void persistBook(fill);
        }}
        onCancel={() => setPendingConfirm(null)}
      />
    </>
  );
}
