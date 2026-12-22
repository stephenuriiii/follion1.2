import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import gsap from 'gsap';
import {
  ArrowLeft,
  BookOpen,
  Check,
  Copy,
  Edit3,
  FileText,
  Plus,
  Star,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  Book,
  BookNote,
  BookPdfMeta,
  BookStatus,
  NoteType,
  ProgressLog,
  ReaderState,
} from '../types';
import {
  DatabaseError,
  deleteBookAtomic,
  deleteNote,
  deletePdfAtomic,
  getBookById,
  getNotesByBook,
  getPdfMeta,
  getProgressLogsByBook,
  getReaderState,
  putBook,
  putNote,
  saveBookAndLogsAtomic,
  saveBookWithCoverAtomic,
} from '../db/indexedDB';
import { getStoreVersion, useOnStoresChange } from '../db/dbEvents';
import {
  invalidateBlobCacheForId,
  primeCachedBlobUrl,
} from '../utils/blobUrlCache';
import { beginBusyOperation, endBusyOperation } from '../utils/pwa';
import {
  applyManualStatusChange,
  checkManualStatusChange,
  recalculateBookAfterLogMutation,
  recalculateBookForTotalPages,
  STATUS_LABELS,
} from '../utils/bookHelpers';
import { formatDateId, today } from '../utils/dateHelpers';
import {
  formatPdfSizeId,
  inspectPdfAndExtractCover,
  PdfValidationError,
} from '../utils/pdfHelpers';
import { goBackOrFallback, navigate } from '../utils/router';
import { BookFormModal } from './BookFormModal';
import { ConfirmDialog } from './ConfirmDialog';
import { CoverImage } from './CoverImage';
import { NoteFormModal } from './NoteFormModal';
import { ProgressLogModal } from './ProgressLogModal';
import { StatusBadge } from './StatusBadge';
import { Button, Card, EmptyState, IconButton } from './UI';

interface BookDetailScreenProps {
  bookId: string;
  initialTab?: 'history' | 'notes';
}

type DetailTab = 'history' | 'notes';
type NoteFilter = 'all' | NoteType;

const STATUS_ORDER: readonly BookStatus[] = ['want', 'reading', 'paused', 'read'];

export function BookDetailScreen({ bookId, initialTab }: BookDetailScreenProps) {
  const containerRef = useRef<HTMLElement | null>(null);
  const [book, setBook] = useState<Book | null>(null);
  const [logs, setLogs] = useState<ProgressLog[]>([]);
  const [notes, setNotes] = useState<BookNote[]>([]);
  const [pdfMeta, setPdfMeta] = useState<BookPdfMeta | null>(null);
  const [readerState, setReaderState] = useState<ReaderState | null>(null);
  const [pdfProcessing, setPdfProcessing] = useState(false);
  const [deletePdfConfirmOpen, setDeletePdfConfirmOpen] = useState(false);
  const [deletingPdf, setDeletingPdf] = useState(false);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<DetailTab>(initialTab ?? 'history');

  useEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab);
    }
  }, [initialTab, bookId]);
  const [noteFilter, setNoteFilter] = useState<NoteFilter>('all');
  const [coverVersion, setCoverVersion] = useState(0);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [editBookOpen, setEditBookOpen] = useState(false);
  const [logModalOpen, setLogModalOpen] = useState(false);
  const [editingLog, setEditingLog] = useState<ProgressLog | null>(null);
  const [noteModalOpen, setNoteModalOpen] = useState(false);
  const [editingNote, setEditingNote] = useState<BookNote | null>(null);

  const [deleteBookConfirmOpen, setDeleteBookConfirmOpen] = useState(false);
  const [deletingBook, setDeletingBook] = useState(false);

  const [deletingLogTarget, setDeletingLogTarget] = useState<ProgressLog | null>(
    null
  );
  const [deletingNoteTarget, setDeletingNoteTarget] = useState<BookNote | null>(
    null
  );

  const [statusConfirm, setStatusConfirm] = useState<{
    nextStatus: BookStatus;
    message: string;
    fillFullProgress: boolean;
  } | null>(null);

  const [markReadOffer, setMarkReadOffer] = useState<{
    book: Book;
    finishedAt: string;
  } | null>(null);

  const loadAll = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setErrorMsg(null);
    try {
      const [foundBook, foundLogs, foundNotes, foundPdfMeta, foundReaderState] =
        await Promise.all([
          getBookById(bookId),
          getProgressLogsByBook(bookId),
          getNotesByBook(bookId),
          getPdfMeta(bookId),
          getReaderState(bookId),
        ]);
      setBook(foundBook ?? null);
      setLogs(foundLogs);
      setNotes(foundNotes);
      setPdfMeta(foundPdfMeta);
      setReaderState(foundReaderState);
    } catch (err) {
      if (err instanceof DatabaseError) {
        setErrorMsg(err.userMessage);
      } else {
        setErrorMsg('Gagal memuat detail buku.');
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, [bookId]);

  useEffect(() => {
    void loadAll(false);
  }, [loadAll]);

  useOnStoresChange(['books', 'pdfs', 'readerState', 'progressLogs', 'notes'], () => {
    void loadAll(true);
  });

  useEffect(() => {
    const el = containerRef.current;
    if (!el || loading) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const tween = gsap.fromTo(
      el,
      { opacity: 0, y: 6 },
      { opacity: 1, y: 0, duration: 0.2, ease: 'power2.out' }
    );
    return () => {
      tween.kill();
    };
  }, [loading, bookId]);

  const groupedLogs = useMemo(() => {
    const sortedDesc = [...logs].sort((a, b) => {
      const byDate = b.date.localeCompare(a.date);
      if (byDate !== 0) return byDate;
      return b.createdAt.localeCompare(a.createdAt);
    });

    const groups: Array<{
      date: string;
      totalPagesRead: number;
      items: ProgressLog[];
    }> = [];

    for (const item of sortedDesc) {
      const last = groups[groups.length - 1];
      if (last && last.date === item.date) {
        last.items.push(item);
        last.totalPagesRead += item.pagesRead;
      } else {
        groups.push({
          date: item.date,
          totalPagesRead: item.pagesRead,
          items: [item],
        });
      }
    }
    return groups;
  }, [logs]);

  const filteredNotes = useMemo(() => {
    const sorted = [...notes].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    if (noteFilter === 'all') return sorted;
    return sorted.filter((n) => n.type === noteFilter);
  }, [notes, noteFilter]);

  async function applyStatusChange(
    targetBook: Book,
    nextStatus: BookStatus,
    fillFullProgress: boolean
  ) {
    try {
      const updated = applyManualStatusChange(targetBook, nextStatus, {
        fillFullProgress,
      });
      await putBook(updated);
      setBook(updated);
    } catch (err) {
      setErrorMsg(
        err instanceof DatabaseError
          ? err.userMessage
          : 'Gagal memperbarui status buku.'
      );
    }
  }

  function handleSelectStatus(nextStatus: BookStatus) {
    if (!book || nextStatus === book.status) return;
    const check = checkManualStatusChange(book, nextStatus);
    if (check.requiresConfirmation && check.confirmMessage) {
      setStatusConfirm({
        nextStatus,
        message: check.confirmMessage,
        fillFullProgress: check.confirmReason === 'fill_full_progress',
      });
      return;
    }
    void applyStatusChange(book, nextStatus, false);
  }

  async function handleConfirmDeleteBook() {
    if (!book) return;
    setDeletingBook(true);
    try {
      await deleteBookAtomic(book.id);
      navigate('/books');
    } catch (err) {
      setErrorMsg(
        err instanceof DatabaseError
          ? err.userMessage
          : 'Gagal menghapus buku.'
      );
      setDeletingBook(false);
      setDeleteBookConfirmOpen(false);
    }
  }

  async function handleConfirmDeleteLog() {
    if (!book || !deletingLogTarget) return;
    const remaining = logs.filter((l) => l.id !== deletingLogTarget.id);
    try {
      const outcome = recalculateBookAfterLogMutation(book, remaining);
      await saveBookAndLogsAtomic(outcome.book, outcome.logs);
      setBook(outcome.book);
      setLogs(outcome.logs);
      setDeletingLogTarget(null);
      if (outcome.suggestMarkRead) {
        setMarkReadOffer({
          book: outcome.book,
          finishedAt: outcome.suggestedFinishedAt ?? today(),
        });
      }
    } catch (err) {
      setErrorMsg(
        err instanceof DatabaseError ? err.userMessage : 'Gagal menghapus log.'
      );
      setDeletingLogTarget(null);
    }
  }

  async function handleConfirmDeleteNote() {
    if (!deletingNoteTarget) return;
    try {
      await deleteNote(deletingNoteTarget.id);
      setNotes((prev) => prev.filter((n) => n.id !== deletingNoteTarget.id));
      setDeletingNoteTarget(null);
    } catch (err) {
      setErrorMsg(
        err instanceof DatabaseError
          ? err.userMessage
          : 'Gagal menghapus catatan.'
      );
      setDeletingNoteTarget(null);
    }
  }

  async function handleToggleFavorite(noteItem: BookNote) {
    const updated: BookNote = {
      ...noteItem,
      favorite: !noteItem.favorite,
      updatedAt: new Date().toISOString(),
    };
    try {
      await putNote(updated);
      setNotes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
    } catch (err) {
      setErrorMsg(
        err instanceof DatabaseError
          ? err.userMessage
          : 'Gagal memperbarui status favorit.'
      );
    }
  }

  async function handleCopyText(noteItem: BookNote) {
    try {
      await navigator.clipboard.writeText(noteItem.text);
      setCopiedId(noteItem.id);
      window.setTimeout(() => {
        setCopiedId((curr) => (curr === noteItem.id ? null : curr));
      }, 1800);
    } catch {
      setErrorMsg('Clipboard tidak tersedia pada peramban ini.');
    }
  }

  async function handleAttachPdf(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !book) return;

    setPdfProcessing(true);
    setErrorMsg(null);
    beginBusyOperation();
    try {
      const { totalPages, coverBlob } = await inspectPdfAndExtractCover(file);
      const nowIso = new Date().toISOString();

      let nextBook: Book = {
        ...book,
        hasPdf: true,
        pdfFileName: file.name,
        pdfSizeBytes: file.size,
        imageVersion: (book.imageVersion ?? 0) + 1,
        updatedAt: nowIso,
      };
      let nextLogs: ProgressLog[] | undefined;

      if (!book.totalPages || book.totalPages <= 0) {
        const recalc = recalculateBookForTotalPages(
          nextBook,
          logs,
          totalPages,
          nowIso
        );
        nextBook = recalc.book;
        nextLogs = recalc.logs;
      }

      try {
        await saveBookWithCoverAtomic(
          nextBook,
          { type: 'put', blob: coverBlob },
          nextLogs,
          {
            type: 'put',
            pdf: {
              blob: file,
              fileName: file.name,
              sizeBytes: file.size,
              totalPages,
              updatedAt: nowIso,
            },
          }
        );
      } catch (writeErr) {
        invalidateBlobCacheForId(nextBook.id);
        throw writeErr;
      }

      const nextCoverVer = coverVersion + 1;
      const versionKey = `v${nextBook.imageVersion ?? 0}:${nextBook.updatedAt}:${nextCoverVer}:${getStoreVersion('covers')}`;
      await primeCachedBlobUrl(nextBook.id, versionKey, coverBlob);

      setBook(nextBook);
      if (nextLogs) setLogs(nextLogs);
      setPdfMeta({
        bookId: nextBook.id,
        fileName: file.name,
        sizeBytes: file.size,
        totalPages,
        updatedAt: nowIso,
      });
      setReaderState(null);
      setCoverVersion(nextCoverVer);
    } catch (err) {
      if (err instanceof PdfValidationError || err instanceof DatabaseError) {
        setErrorMsg(
          err instanceof DatabaseError ? err.userMessage : err.message
        );
      } else if (err instanceof Error && err.message) {
        setErrorMsg(err.message);
      } else {
        setErrorMsg('Gagal melampirkan berkas PDF.');
      }
    } finally {
      setPdfProcessing(false);
      endBusyOperation();
    }
  }

  async function handleConfirmDeletePdf() {
    if (!book) return;
    setDeletingPdf(true);
    setErrorMsg(null);
    try {
      const updated = await deletePdfAtomic(book);
      setBook(updated);
      setPdfMeta(null);
      setReaderState(null);
      setDeletePdfConfirmOpen(false);
    } catch (err) {
      setErrorMsg(
        err instanceof DatabaseError
          ? err.userMessage
          : 'Gagal menghapus lampiran PDF.'
      );
      setDeletePdfConfirmOpen(false);
    } finally {
      setDeletingPdf(false);
    }
  }

  if (loading) {
    return (
      <section className="py-6 text-[13px] text-[var(--ink-70)]">
        Memuat detail buku...
      </section>
    );
  }

  if (!book) {
    return (
      <section className="page-stack">
        <div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => goBackOrFallback('/books')}
          >
            <ArrowLeft size={14} strokeWidth={2} aria-hidden="true" />
            <span>Kembali ke Daftar Buku</span>
          </Button>
        </div>
        <Card>
          <p className="text-[13px] text-[var(--ink-70)] m-0">
            Buku tidak ditemukan atau sudah dihapus.
          </p>
        </Card>
      </section>
    );
  }

  return (
    <section ref={containerRef} className="page-stack">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button
          variant="secondary"
          size="sm"
          onClick={() => goBackOrFallback('/books')}
        >
          <ArrowLeft size={14} strokeWidth={2} aria-hidden="true" />
          <span>Kembali</span>
        </Button>

        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setEditBookOpen(true)}
          >
            <Edit3 size={14} strokeWidth={2} aria-hidden="true" />
            <span>Ubah</span>
          </Button>
          <Button
            variant="danger"
            size="sm"
            onClick={() => setDeleteBookConfirmOpen(true)}
          >
            <Trash2 size={14} strokeWidth={2} aria-hidden="true" />
            <span>Hapus</span>
          </Button>
        </div>
      </div>

      {errorMsg ? (
        <p role="alert" className="alert-banner-terracotta m-0 font-semibold">
          {errorMsg}
        </p>
      ) : null}

      <Card className="space-y-4">
        <div className="flex flex-col sm:flex-row gap-4">
          <CoverImage
            bookId={book.id}
            title={book.title}
            imageVersion={book.imageVersion}
            updatedAt={book.updatedAt}
            refreshKey={coverVersion}
            size="lg"
            className="w-24 sm:w-28 aspect-[2/3] shrink-0 mx-auto sm:mx-0"
          />

          <div className="min-w-0 flex-1 space-y-3">
            <div>
              <div className="mb-1.5">
                <StatusBadge status={book.status} />
              </div>
              <h1 className="page-title leading-snug">
                {book.title}
              </h1>
              <p className="text-[13px] text-[var(--ink-70)] m-0 mt-0.5">
                {book.author || 'Penulis tidak diketahui'}
              </p>
            </div>

            <dl className="grid grid-cols-2 sm:grid-cols-3 gap-x-3 gap-y-2 text-xs m-0 pt-0.5">
              {book.genre ? (
                <div>
                  <dt className="text-[var(--ink-70)] font-semibold">Genre</dt>
                  <dd className="text-[var(--ink)] m-0 mt-0.5">{book.genre}</dd>
                </div>
              ) : null}
              {book.totalPages ? (
                <div>
                  <dt className="text-[var(--ink-70)] font-semibold">Halaman</dt>
                  <dd className="text-[var(--ink)] m-0 mt-0.5 tabular-nums">
                    {book.totalPages} halaman
                  </dd>
                </div>
              ) : null}
              {book.startedAt ? (
                <div>
                  <dt className="text-[var(--ink-70)] font-semibold">Mulai</dt>
                  <dd className="text-[var(--ink)] m-0 mt-0.5">
                    {formatDateId(book.startedAt)}
                  </dd>
                </div>
              ) : null}
              {book.finishedAt ? (
                <div>
                  <dt className="text-[var(--ink-70)] font-semibold">Selesai</dt>
                  <dd className="text-[var(--ink)] m-0 mt-0.5">
                    {formatDateId(book.finishedAt)}
                  </dd>
                </div>
              ) : null}
              {book.status === 'read' && book.rating ? (
                <div>
                  <dt className="text-[var(--ink-70)] font-semibold">Rating</dt>
                  <dd className="text-[var(--ink)] font-semibold m-0 mt-0.5 tabular-nums">
                    {book.rating} dari 5
                  </dd>
                </div>
              ) : null}
              {book.publisher ? (
                <div>
                  <dt className="text-[var(--ink-70)] font-semibold">Penerbit</dt>
                  <dd className="text-[var(--ink)] m-0 mt-0.5">{book.publisher}</dd>
                </div>
              ) : null}
              {book.year ? (
                <div>
                  <dt className="text-[var(--ink-70)] font-semibold">Tahun</dt>
                  <dd className="text-[var(--ink)] m-0 mt-0.5 tabular-nums">{book.year}</dd>
                </div>
              ) : null}
              {book.isbn ? (
                <div>
                  <dt className="text-[var(--ink-70)] font-semibold">ISBN</dt>
                  <dd className="text-[var(--ink)] m-0 mt-0.5">{book.isbn}</dd>
                </div>
              ) : null}
            </dl>

            {book.synopsis ? (
              <p className="text-[13px] text-[var(--ink-70)] m-0 pt-0.5 whitespace-pre-line leading-relaxed">
                {book.synopsis}
              </p>
            ) : null}
          </div>
        </div>

        <div className="border-t border-[var(--beige)] pt-3 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1.5 flex-1 min-w-[180px]">
              <div className="flex items-center justify-between text-xs font-semibold text-[var(--ink)] tabular-nums">
                <span>
                  {book.totalPages
                    ? `Halaman ${book.currentPage} dari ${book.totalPages}`
                    : 'Progres bacaan'}
                </span>
                <span>{book.percent}%</span>
              </div>
              <div className="w-full h-1.5 rounded-[var(--radius-full)] bg-[var(--beige)] overflow-hidden">
                <div
                  className="h-full bg-[var(--ink)]"
                  style={{ width: `${book.percent}%` }}
                />
              </div>
            </div>

            <Button
              size="sm"
              onClick={() => {
                setEditingLog(null);
                setLogModalOpen(true);
              }}
            >
              <Plus size={14} strokeWidth={2} aria-hidden="true" />
              <span>Catat Progres</span>
            </Button>
          </div>

          <div>
            <span className="block text-xs font-semibold text-[var(--ink-70)] mb-1.5">
              Berkas PDF
            </span>
            <div className="rounded-[var(--radius-control)] border border-[var(--beige)] bg-[var(--card-surface)] p-2.5 space-y-2">
              {pdfMeta ? (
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
                        {pdfMeta.fileName}
                      </p>
                      <p className="text-[11px] text-[var(--ink-70)] m-0 tabular-nums">
                        {formatPdfSizeId(pdfMeta.sizeBytes)} · {pdfMeta.totalPages} halaman
                        {readerState && readerState.page > 1
                          ? ` · Terakhir hal. ${readerState.page}`
                          : ''}
                      </p>
                    </div>
                  </div>
                </div>
              ) : book.hasPdf ? (
                <p className="text-xs font-semibold text-[var(--terracotta-deep)] m-0">
                  PDF perlu diunggah ulang{book.pdfFileName ? ` (${book.pdfFileName})` : ''}.
                </p>
              ) : null}

              <div className="flex flex-wrap items-center gap-2">
                {pdfMeta ? (
                  <Button
                    size="sm"
                    onClick={() =>
                      navigate(`/baca/${encodeURIComponent(book.id)}`)
                    }
                  >
                    <BookOpen size={14} strokeWidth={2} aria-hidden="true" />
                    <span>
                      {(readerState && readerState.page > 1) ||
                      book.currentPage > 0 ||
                      book.percent > 0
                        ? 'Lanjut baca'
                        : 'Baca'}
                    </span>
                  </Button>
                ) : null}

                <label
                  className={`btn-secondary btn-sm ${
                    pdfProcessing
                      ? 'opacity-70 pointer-events-none'
                      : 'cursor-pointer'
                  }`}
                >
                  <Upload size={14} strokeWidth={2} aria-hidden="true" />
                  <span>
                    {pdfProcessing
                      ? 'Memproses PDF...'
                      : pdfMeta
                        ? 'Ganti PDF'
                        : 'Lampirkan PDF'}
                  </span>
                  <input
                    type="file"
                    accept="application/pdf,.pdf"
                    onChange={(e) => void handleAttachPdf(e)}
                    disabled={pdfProcessing}
                    className="sr-only"
                  />
                </label>

                {pdfMeta ? (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setDeletePdfConfirmOpen(true)}
                    disabled={pdfProcessing}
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

          <div>
            <span className="block text-xs font-semibold text-[var(--ink-70)] mb-1.5">
              Ubah status buku
            </span>
            <div
              role="group"
              aria-label="Pilih status buku"
              className="grid grid-cols-2 sm:grid-cols-4 gap-2"
            >
              {STATUS_ORDER.map((s) => {
                const active = book.status === s;
                return (
                  <button
                    key={s}
                    type="button"
                    onClick={() => handleSelectStatus(s)}
                    aria-pressed={active}
                    className={`h-8 px-3 rounded-[var(--radius-control)] border text-xs font-semibold cursor-pointer transition-colors ${
                      active
                        ? 'bg-[var(--ink)] border-[var(--ink)] text-[var(--cream)]'
                        : 'bg-[var(--beige)] border-transparent text-[var(--ink)] hover:bg-[var(--beige-pressed)]'
                    }`}
                  >
                    {STATUS_LABELS[s]}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </Card>

      <div className="space-y-3">
        <div
          role="tablist"
          aria-label="Detail bacaan"
          className="flex gap-2 border-b border-[var(--beige)] pb-2.5"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'history'}
            onClick={() => setActiveTab('history')}
            className={`h-8 px-3.5 rounded-[var(--radius-control)] border text-xs font-semibold cursor-pointer tabular-nums transition-colors ${
              activeTab === 'history'
                ? 'bg-[var(--ink)] border-[var(--ink)] text-[var(--cream)]'
                : 'bg-[var(--beige)] border-transparent text-[var(--ink)] hover:bg-[var(--beige-pressed)]'
            }`}
          >
            Riwayat ({logs.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'notes'}
            onClick={() => setActiveTab('notes')}
            className={`h-8 px-3.5 rounded-[var(--radius-control)] border text-xs font-semibold cursor-pointer tabular-nums transition-colors ${
              activeTab === 'notes'
                ? 'bg-[var(--ink)] border-[var(--ink)] text-[var(--cream)]'
                : 'bg-[var(--beige)] border-transparent text-[var(--ink)] hover:bg-[var(--beige-pressed)]'
            }`}
          >
            Catatan ({notes.length})
          </button>
        </div>

        {activeTab === 'history' ? (
          <div role="tabpanel" className="space-y-3">
            {groupedLogs.length === 0 ? (
              <EmptyState
                message="Belum ada riwayat progres untuk buku ini."
                action={
                  <Button
                    size="sm"
                    onClick={() => {
                      setEditingLog(null);
                      setLogModalOpen(true);
                    }}
                  >
                    <Plus size={14} strokeWidth={2} aria-hidden="true" />
                    <span>Catat Progres Pertama</span>
                  </Button>
                }
              />
            ) : (
              groupedLogs.map((group) => (
                <Card key={group.date} className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--beige)] pb-2">
                    <h2 className="text-xs font-bold text-[var(--ink)] m-0">
                      {formatDateId(group.date, 'long')}
                    </h2>
                    {group.totalPagesRead > 0 ? (
                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded-[var(--radius-sm)] bg-[var(--beige)] text-[var(--ink)] tabular-nums">
                        +{group.totalPagesRead} halaman
                      </span>
                    ) : null}
                  </div>

                  <ul className="list-none m-0 p-0 divide-y divide-[var(--beige)]">
                    {group.items.map((item) => (
                      <li
                        key={item.id}
                        className="py-2.5 first:pt-0 last:pb-0 flex flex-wrap items-start justify-between gap-2.5"
                      >
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2 text-[13px] font-semibold text-[var(--ink)] tabular-nums">
                            <span>
                              {item.page !== null
                                ? `Halaman ${item.page} (${item.percent}%)`
                                : `${item.percent}%`}
                            </span>
                            {item.pagesRead > 0 ? (
                              <span className="text-xs font-normal text-[var(--ink-70)]">
                                (+{item.pagesRead} hal.)
                              </span>
                            ) : null}
                            {item.isCorrection ? (
                              <span className="text-[11px] font-semibold px-2 py-0.5 rounded-[var(--radius-sm)] bg-[var(--terracotta)] text-[var(--ink)] border border-[var(--ink)]">
                                Koreksi
                              </span>
                            ) : null}
                          </div>
                          {item.note ? (
                            <p className="text-xs text-[var(--ink-70)] m-0">
                              {item.note}
                            </p>
                          ) : null}
                        </div>

                        <div className="flex items-center gap-2">
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => {
                              setEditingLog(item);
                              setLogModalOpen(true);
                            }}
                            aria-label={`Ubah log ${formatDateId(item.date)}`}
                          >
                            Ubah
                          </Button>
                          <Button
                            variant="danger"
                            size="sm"
                            onClick={() => setDeletingLogTarget(item)}
                            aria-label={`Hapus log ${formatDateId(item.date)}`}
                          >
                            Hapus
                          </Button>
                        </div>
                      </li>
                    ))}
                  </ul>
                </Card>
              ))
            )}
          </div>
        ) : (
          <div role="tabpanel" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-1.5 py-1">
                {(
                  [
                    { key: 'all', label: 'Semua' },
                    { key: 'note', label: 'Catatan' },
                    { key: 'quote', label: 'Kutipan' },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.key}
                    type="button"
                    onClick={() => setNoteFilter(f.key)}
                    aria-pressed={noteFilter === f.key}
                    className="chip-btn"
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              <Button
                size="sm"
                onClick={() => {
                  setEditingNote(null);
                  setNoteModalOpen(true);
                }}
              >
                <Plus size={14} strokeWidth={2} aria-hidden="true" />
                <span>Tambah Catatan</span>
              </Button>
            </div>

            {filteredNotes.length === 0 ? (
              <EmptyState message="Belum ada catatan atau kutipan untuk filter ini." />
            ) : (
              <div className="space-y-2.5">
                {filteredNotes.map((item) => (
                  <Card key={item.id} as="article" className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className={`text-[11px] font-semibold px-2 py-0.5 rounded-[var(--radius-sm)] text-[var(--ink)] ${
                            item.type === 'quote'
                              ? 'bg-[var(--terracotta)]'
                              : 'bg-[var(--beige)]'
                          }`}
                        >
                          {item.type === 'quote' ? 'Kutipan' : 'Catatan'}
                        </span>
                        {item.page != null ? (
                          <span className="text-xs font-semibold text-[var(--ink-70)] tabular-nums">
                            hal. {item.page}
                          </span>
                        ) : null}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <IconButton
                          size="sm"
                          variant={item.favorite ? 'terracotta' : 'beige'}
                          onClick={() => void handleToggleFavorite(item)}
                          aria-pressed={item.favorite}
                          aria-label={
                            item.favorite ? 'Hapus dari favorit' : 'Tandai favorit'
                          }
                        >
                          <Star
                            size={14}
                            strokeWidth={2}
                            fill={item.favorite ? 'currentColor' : 'none'}
                            aria-hidden="true"
                          />
                        </IconButton>

                        {item.type === 'quote' ? (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => void handleCopyText(item)}
                            aria-label="Salin kutipan"
                          >
                            {copiedId === item.id ? (
                              <>
                                <Check size={14} strokeWidth={2} aria-hidden="true" />
                                <span>Tersalin</span>
                              </>
                            ) : (
                              <>
                                <Copy size={14} strokeWidth={2} aria-hidden="true" />
                                <span>Salin</span>
                              </>
                            )}
                          </Button>
                        ) : null}

                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            setEditingNote(item);
                            setNoteModalOpen(true);
                          }}
                        >
                          Ubah
                        </Button>

                        <Button
                          variant="danger"
                          size="sm"
                          onClick={() => setDeletingNoteTarget(item)}
                        >
                          Hapus
                        </Button>
                      </div>
                    </div>

                    <p
                      className={`text-[13px] text-[var(--ink)] m-0 whitespace-pre-line leading-relaxed ${
                        item.type === 'quote'
                          ? 'font-serif border-l-2 border-[var(--terracotta)] pl-3 italic'
                          : ''
                      }`}
                    >
                      {item.text}
                    </p>
                  </Card>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      <BookFormModal
        open={editBookOpen}
        book={book}
        onClose={() => setEditBookOpen(false)}
        onSaved={(saved) => {
          setEditBookOpen(false);
          setBook(saved);
          setCoverVersion((v) => v + 1);
          void getProgressLogsByBook(saved.id).then(setLogs);
        }}
      />

      <ProgressLogModal
        open={logModalOpen}
        book={book}
        existingLogs={logs}
        editingLog={editingLog}
        onClose={() => {
          setLogModalOpen(false);
          setEditingLog(null);
        }}
        onSaved={(outcome) => {
          setLogModalOpen(false);
          setEditingLog(null);
          setBook(outcome.book);
          setLogs(outcome.logs);
          if (outcome.suggestMarkRead) {
            setMarkReadOffer({
              book: outcome.book,
              finishedAt: outcome.suggestedFinishedAt ?? today(),
            });
          }
        }}
      />

      <NoteFormModal
        open={noteModalOpen}
        fixedBookId={book.id}
        editingNote={editingNote}
        onClose={() => {
          setNoteModalOpen(false);
          setEditingNote(null);
        }}
        onSaved={(savedNote) => {
          setNoteModalOpen(false);
          setEditingNote(null);
          setNotes((prev) => {
            const exists = prev.some((n) => n.id === savedNote.id);
            return exists
              ? prev.map((n) => (n.id === savedNote.id ? savedNote : n))
              : [savedNote, ...prev];
          });
        }}
      />

      <ConfirmDialog
        open={deleteBookConfirmOpen}
        title="Hapus Buku"
        message={`Hapus "${book.title}" beserta sampul, berkas PDF, riwayat progres, dan semua catatannya? Tindakan ini tidak dapat dibatalkan.`}
        confirmLabel="Hapus Buku"
        destructive
        busy={deletingBook}
        onConfirm={() => void handleConfirmDeleteBook()}
        onCancel={() => setDeleteBookConfirmOpen(false)}
      />

      <ConfirmDialog
        open={deletePdfConfirmOpen}
        title="Hapus Lampiran PDF"
        message="Hapus berkas PDF dari buku ini? Sampul dan catatan bacaan akan tetap disimpan."
        confirmLabel="Hapus PDF"
        destructive
        busy={deletingPdf}
        onConfirm={() => void handleConfirmDeletePdf()}
        onCancel={() => setDeletePdfConfirmOpen(false)}
      />

      <ConfirmDialog
        open={Boolean(deletingLogTarget)}
        title="Hapus Log Progres"
        message="Hapus entri progres ini? Progres buku akan dihitung ulang dari log yang tersisa."
        confirmLabel="Hapus Log"
        destructive
        onConfirm={() => void handleConfirmDeleteLog()}
        onCancel={() => setDeletingLogTarget(null)}
      />

      <ConfirmDialog
        open={Boolean(deletingNoteTarget)}
        title="Hapus Catatan"
        message="Hapus catatan ini dari buku?"
        confirmLabel="Hapus"
        destructive
        onConfirm={() => void handleConfirmDeleteNote()}
        onCancel={() => setDeletingNoteTarget(null)}
      />

      <ConfirmDialog
        open={Boolean(statusConfirm)}
        title="Konfirmasi Status"
        message={statusConfirm?.message ?? ''}
        confirmLabel="Ya, ubah status"
        onConfirm={() => {
          if (!statusConfirm) return;
          const { nextStatus, fillFullProgress } = statusConfirm;
          setStatusConfirm(null);
          void applyStatusChange(book, nextStatus, fillFullProgress);
        }}
        onCancel={() => setStatusConfirm(null)}
      />

      <ConfirmDialog
        open={Boolean(markReadOffer)}
        title="Selesaikan Buku"
        message="Progres bacaan telah mencapai 100%. Tandai buku ini sebagai Read dan isi tanggal selesai?"
        confirmLabel="Tandai Read"
        cancelLabel="Belum"
        onConfirm={() => {
          if (!markReadOffer) return;
          const { book: targetBook, finishedAt } = markReadOffer;
          setMarkReadOffer(null);
          const updated = applyManualStatusChange(targetBook, 'read', {
            fillFullProgress: true,
            date: finishedAt,
          });
          void putBook(updated).then(() => setBook(updated));
        }}
        onCancel={() => setMarkReadOffer(null)}
      />
    </section>
  );
}
