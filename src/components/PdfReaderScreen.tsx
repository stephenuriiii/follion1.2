import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type TouchEvent,
} from 'react';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { Book, ProgressLog, ReaderState } from '../types';
import {
  DatabaseError,
  getBookById,
  getPdf,
  getProgressLogsByBook,
  getReaderState,
  putReaderState,
  saveReaderProgressAtomic,
} from '../db/indexedDB';
import {
  addProgressLogToBook,
  applyManualStatusChange,
  clampPage,
  clampPercent,
  createId,
  recalculateBookAfterLogMutation,
  recalculateBookForTotalPages,
} from '../utils/bookHelpers';
import { today } from '../utils/dateHelpers';
import {
  destroyPdfDocument,
  mapPdfOpenError,
  openPdfDocument,
  type PdfDocumentProxy,
  type PdfPageProxy,
  type PdfRenderTask,
} from '../utils/pdfHelpers';
import { goBackOrFallback } from '../utils/router';
import { Button, Card, IconButton } from './UI';

interface PdfReaderScreenProps {
  bookId: string;
}

const MIN_ZOOM = 0.75;
const MAX_ZOOM = 2.5;
const ZOOM_STEP = 0.25;
const SAVE_DEBOUNCE_MS = 600;

export function PdfReaderScreen({ bookId }: PdfReaderScreenProps) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pdfDocRef = useRef<PdfDocumentProxy | null>(null);
  const renderTaskRef = useRef<PdfRenderTask | null>(null);
  const currentPageObjRef = useRef<PdfPageProxy | null>(null);
  const prefetchedPageRef = useRef<{ pageNum: number; page: PdfPageProxy } | null>(
    null
  );
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);

  const bookRef = useRef<Book | null>(null);
  const logsRef = useRef<ProgressLog[]>([]);
  const totalPagesRef = useRef(0);
  const pageRef = useRef(1);
  const initialPageRef = useRef(1);
  const hasTurnedPageRef = useRef(false);
  const lastSyncedPageRef = useRef<number | null>(null);
  const sessionLogIdRef = useRef<string>(createId('log'));
  const sessionCreatedAtRef = useRef<string>(new Date().toISOString());
  const syncChainRef = useRef<Promise<void>>(Promise.resolve());

  const [bookTitle, setBookTitle] = useState('Membaca PDF');
  const [totalPages, setTotalPages] = useState(0);
  const [page, setPage] = useState(1);
  const [jumpInput, setJumpInput] = useState('1');
  const [zoom, setZoom] = useState(1);
  const [containerWidth, setContainerWidth] = useState(0);
  const [loading, setLoading] = useState(true);
  const [rendering, setRendering] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  pageRef.current = page;
  totalPagesRef.current = totalPages;

  const persistReaderStateOnly = useCallback(
    async (targetPage: number) => {
      const total = totalPagesRef.current;
      if (total <= 0) return;
      const clamped = Math.max(1, Math.min(total, Math.round(targetPage)));
      const state: ReaderState = {
        bookId,
        page: clamped,
        totalPages: total,
        updatedAt: new Date().toISOString(),
        sessionLogId: sessionLogIdRef.current,
      };
      try {
        await putReaderState(state);
      } catch {
        // Abaikan error sementara saat debounce; akan disinkronkan ulang saat keluar
      }
    },
    [bookId]
  );

  const syncSessionProgress = useCallback(
    (force = false): Promise<void> => {
      const run = async () => {
        const currentBook = bookRef.current;
        const total = totalPagesRef.current;
        if (!currentBook || total <= 0) return;

        const targetPage = Math.max(1, Math.min(total, Math.round(pageRef.current)));
        const shouldSyncLog =
          force ||
          hasTurnedPageRef.current ||
          targetPage !== initialPageRef.current ||
          (currentBook.currentPage === 0 && currentBook.percent === 0);

        if (!shouldSyncLog) return;
        if (lastSyncedPageRef.current === targetPage) return;

        const nowIso = new Date().toISOString();
        const todayYmd = today();
        const sessionId = sessionLogIdRef.current;

        let workingBook = currentBook;
        let workingLogs = logsRef.current;

        if (workingBook.totalPages !== total) {
          const normalized = recalculateBookForTotalPages(
            workingBook,
            workingLogs,
            total,
            nowIso
          );
          workingBook = normalized.book;
          workingLogs = normalized.logs;
        }

        const existingIdx = workingLogs.findIndex((l) => l.id === sessionId);
        let nextBook: Book;
        let nextLogs: ProgressLog[];

        if (existingIdx >= 0) {
          const updatedLogs = workingLogs.map((item) =>
            item.id === sessionId
              ? {
                  ...item,
                  date: todayYmd,
                  page: targetPage,
                  percent: clampPercent((targetPage / total) * 100),
                }
              : item
          );
          const outcome = recalculateBookAfterLogMutation(
            workingBook,
            updatedLogs,
            nowIso
          );
          nextBook = outcome.book;
          nextLogs = outcome.logs;
          if (nextBook.status === 'want' || nextBook.status === 'paused') {
            nextBook = applyManualStatusChange(nextBook, 'reading', {
              date: todayYmd,
              nowIso,
            });
          }
        } else {
          const outcome = addProgressLogToBook(
            workingBook,
            workingLogs,
            {
              id: sessionId,
              bookId: workingBook.id,
              date: todayYmd,
              page: targetPage,
              percent: null,
              note: '',
              createdAt: sessionCreatedAtRef.current,
            },
            nowIso
          );
          nextBook = outcome.book;
          nextLogs = outcome.logs;
        }

        if (targetPage >= total) {
          nextBook = applyManualStatusChange(nextBook, 'read', {
            fillFullProgress: true,
            date: todayYmd,
            nowIso,
          });
        }

        const nextState: ReaderState = {
          bookId: nextBook.id,
          page: targetPage,
          totalPages: total,
          updatedAt: nowIso,
          sessionLogId: sessionId,
        };

        try {
          await saveReaderProgressAtomic(nextBook, nextLogs, nextState);
          bookRef.current = nextBook;
          logsRef.current = nextLogs;
          lastSyncedPageRef.current = targetPage;
        } catch {
          // Jangan memblokir navigasi keluar jika penulisan DB gagal saat unload
        }
      };

      syncChainRef.current = syncChainRef.current.then(run, run);
      return syncChainRef.current;
    },
    []
  );

  // Muat metadata buku, log, state pembaca, dan dokumen PDF sekali saat dibuka
  useEffect(() => {
    let cancelled = false;
    sessionLogIdRef.current = createId('log');
    sessionCreatedAtRef.current = new Date().toISOString();
    hasTurnedPageRef.current = false;
    lastSyncedPageRef.current = null;

    async function initReader() {
      setLoading(true);
      setErrorMsg(null);
      try {
        const [foundBook, foundLogs, foundPdf, foundState] = await Promise.all([
          getBookById(bookId),
          getProgressLogsByBook(bookId),
          getPdf(bookId),
          getReaderState(bookId),
        ]);

        if (cancelled) return;

        if (!foundBook) {
          setErrorMsg('Buku tidak ditemukan atau sudah dihapus.');
          setLoading(false);
          return;
        }

        setBookTitle(foundBook.title);
        bookRef.current = foundBook;
        logsRef.current = foundLogs;

        if (!foundPdf) {
          setErrorMsg('Berkas PDF untuk buku ini belum tersedia atau telah dihapus.');
          setLoading(false);
          return;
        }

        const pdf = await openPdfDocument(foundPdf.blob);
        if (cancelled) {
          await destroyPdfDocument(pdf);
          return;
        }

        pdfDocRef.current = pdf;
        const numPages = pdf.numPages;
        if (!Number.isInteger(numPages) || numPages < 1) {
          setErrorMsg('Berkas PDF tidak memiliki halaman yang dapat ditampilkan.');
          setLoading(false);
          return;
        }

        let startPage = 1;
        if (foundState && foundState.page >= 1) {
          startPage = Math.min(numPages, Math.max(1, Math.round(foundState.page)));
        } else if (foundBook.currentPage >= 1) {
          startPage = Math.min(numPages, Math.max(1, Math.round(foundBook.currentPage)));
        } else if (foundBook.percent > 0) {
          startPage = Math.max(
            1,
            clampPage(Math.round((foundBook.percent / 100) * numPages), numPages)
          );
        }

        initialPageRef.current = startPage;
        totalPagesRef.current = numPages;
        pageRef.current = startPage;
        setTotalPages(numPages);
        setPage(startPage);
        setJumpInput(String(startPage));
        setLoading(false);
      } catch (err) {
        if (cancelled) return;
        if (err instanceof DatabaseError) {
          setErrorMsg(err.userMessage);
        } else {
          setErrorMsg(mapPdfOpenError(err));
        }
        setLoading(false);
      }
    }

    void initReader();

    return () => {
      cancelled = true;
      void syncSessionProgress(true);
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {
          // Abaikan
        }
        renderTaskRef.current = null;
      }
      if (currentPageObjRef.current) {
        currentPageObjRef.current.cleanup();
        currentPageObjRef.current = null;
      }
      if (prefetchedPageRef.current) {
        prefetchedPageRef.current.page.cleanup();
        prefetchedPageRef.current = null;
      }
      const doc = pdfDocRef.current;
      pdfDocRef.current = null;
      if (doc) {
        void destroyPdfDocument(doc);
      }
    };
  }, [bookId, syncSessionProgress]);

  // Pantau lebar area pembaca untuk default fit-width
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;

    const updateWidth = () => {
      if (el.clientWidth > 0) {
        setContainerWidth(el.clientWidth);
      }
    };
    updateWidth();

    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(updateWidth);
      observer.observe(el);
      return () => observer.disconnect();
    }
    window.addEventListener('resize', updateWidth);
    return () => window.removeEventListener('resize', updateWidth);
  }, [loading]);

  // Render satu halaman ke canvas + pra-muat halaman berikutnya
  useEffect(() => {
    const pdf = pdfDocRef.current;
    const canvas = canvasRef.current;
    if (loading || errorMsg || !pdf || !canvas || totalPages <= 0 || containerWidth <= 0) {
      return;
    }

    let cancelled = false;

    async function renderCurrentPage() {
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {
          // Abaikan
        }
        renderTaskRef.current = null;
      }

      setRendering(true);
      try {
        let pageObj: PdfPageProxy;
        if (prefetchedPageRef.current?.pageNum === page) {
          pageObj = prefetchedPageRef.current.page;
          prefetchedPageRef.current = null;
        } else {
          pageObj = await pdf!.getPage(page);
        }

        if (cancelled) {
          pageObj.cleanup();
          return;
        }

        if (currentPageObjRef.current && currentPageObjRef.current !== pageObj) {
          currentPageObjRef.current.cleanup();
        }
        currentPageObjRef.current = pageObj;

        const baseViewport = pageObj.getViewport({ scale: 1 });
        const availWidth = Math.max(240, containerWidth - 20);
        const fitScale = availWidth / Math.max(1, baseViewport.width);
        const effectiveScale = fitScale * zoom;
        const viewport = pageObj.getViewport({ scale: effectiveScale });
        const dpr = Math.min(2, window.devicePixelRatio || 1);

        canvas!.width = Math.max(1, Math.floor(viewport.width * dpr));
        canvas!.height = Math.max(1, Math.floor(viewport.height * dpr));
        canvas!.style.width = `${Math.floor(viewport.width)}px`;
        canvas!.style.height = `${Math.floor(viewport.height)}px`;

        const task = pageObj.render({
          canvas: canvas!,
          viewport,
          transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
          background: 'rgb(255, 255, 255)',
        });
        renderTaskRef.current = task;
        await task.promise;

        if (cancelled) return;
        setRendering(false);

        // Pra-muat halaman berikutnya agar perpindahan halaman lebih sigap
        const nextNum = page + 1;
        if (nextNum <= totalPages) {
          if (
            prefetchedPageRef.current &&
            prefetchedPageRef.current.pageNum !== nextNum
          ) {
            prefetchedPageRef.current.page.cleanup();
            prefetchedPageRef.current = null;
          }
          if (!prefetchedPageRef.current) {
            void pdf!
              .getPage(nextNum)
              .then((nextPage) => {
                if (cancelled) {
                  nextPage.cleanup();
                  return;
                }
                prefetchedPageRef.current = { pageNum: nextNum, page: nextPage };
              })
              .catch(() => {
                // Abaikan pra-muat gagal
              });
          }
        }
      } catch (err) {
        const errName = (err as { name?: string } | null)?.name;
        if (errName === 'RenderingCancelledException' || cancelled) {
          return;
        }
        setRendering(false);
        setErrorMsg(mapPdfOpenError(err));
      }
    }

    void renderCurrentPage();

    return () => {
      cancelled = true;
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {
          // Abaikan
        }
        renderTaskRef.current = null;
      }
    };
  }, [loading, errorMsg, page, totalPages, zoom, containerWidth]);

  // Debounce simpan readerState saat pindah halaman
  useEffect(() => {
    if (loading || errorMsg || totalPages <= 0) return;
    const timer = window.setTimeout(() => {
      void persistReaderStateOnly(page);
    }, SAVE_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [page, loading, errorMsg, totalPages, persistReaderStateOnly]);

  // Paksa simpan saat tab tersembunyi atau aplikasi ditutup
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        void syncSessionProgress();
      }
    };
    const onPageHide = () => {
      void syncSessionProgress();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [syncSessionProgress]);

  const goToPage = useCallback(
    (nextPage: number) => {
      const total = totalPagesRef.current;
      if (total <= 0) return;
      const clamped = Math.max(1, Math.min(total, Math.round(nextPage)));
      if (clamped !== pageRef.current) {
        hasTurnedPageRef.current = true;
      }
      pageRef.current = clamped;
      setPage(clamped);
      setJumpInput(String(clamped));
      if (viewportRef.current) {
        viewportRef.current.scrollTop = 0;
      }
    },
    []
  );

  // Navigasi keyboard panah kiri/kanan
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const active = document.activeElement;
      if (
        active &&
        (active.tagName === 'INPUT' ||
          active.tagName === 'TEXTAREA' ||
          active.tagName === 'SELECT')
      ) {
        return;
      }
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        goToPage(pageRef.current - 1);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        goToPage(pageRef.current + 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [goToPage]);

  async function handleBack() {
    await syncSessionProgress();
    goBackOrFallback(`/book/${encodeURIComponent(bookId)}`);
  }

  function handleJumpSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = Number(jumpInput.trim());
    if (!Number.isFinite(parsed)) {
      setJumpInput(String(page));
      return;
    }
    goToPage(parsed);
  }

  function handleTouchStart(event: TouchEvent<HTMLDivElement>) {
    if (event.touches.length !== 1) {
      swipeStartRef.current = null;
      return;
    }
    const touch = event.touches[0]!;
    swipeStartRef.current = { x: touch.clientX, y: touch.clientY };
  }

  function handleTouchEnd(event: TouchEvent<HTMLDivElement>) {
    const start = swipeStartRef.current;
    swipeStartRef.current = null;
    if (!start || zoom > 1.05 || event.changedTouches.length !== 1) return;
    const end = event.changedTouches[0]!;
    const dx = end.clientX - start.x;
    const dy = end.clientY - start.y;
    if (Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      if (dx < 0) {
        goToPage(page + 1);
      } else {
        goToPage(page - 1);
      }
    }
  }

  return (
    <div className="fixed inset-0 z-30 flex flex-col bg-[var(--cream)] text-[var(--ink)]">
      {/* Bilah atas ringkas */}
      <header className="shrink-0 min-h-12 px-3 py-2 pt-[calc(8px+env(safe-area-inset-top,0px))] bg-[var(--card-surface)] border-b border-[var(--beige)] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void handleBack()}
            aria-label="Kembali ke detail buku"
          >
            <ArrowLeft size={14} strokeWidth={2} aria-hidden="true" />
            <span>Kembali</span>
          </Button>

          <h1 className="font-serif text-sm font-bold text-[var(--ink)] m-0 truncate">
            {bookTitle}
          </h1>
        </div>

        <span className="text-xs font-bold text-[var(--ink-70)] tabular-nums shrink-0">
          {totalPages > 0 ? `${page} / ${totalPages}` : '-'}
        </span>
      </header>

      {/* Area halaman PDF */}
      <div
        ref={viewportRef}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        className="flex-1 overflow-auto overscroll-contain p-2.5 bg-[var(--beige)]/35"
      >
        <div className="min-w-full min-h-full w-max flex items-center justify-center">
          {loading ? (
            <div className="text-[13px] font-medium text-[var(--ink-70)]">
              Memuat PDF...
            </div>
          ) : errorMsg ? (
            <Card className="max-w-sm w-full space-y-3 text-center">
              <p className="text-[13px] font-medium text-[var(--ink)] m-0 leading-relaxed">
                {errorMsg}
              </p>
              <div className="flex justify-center">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void handleBack()}
                >
                  <ArrowLeft size={14} strokeWidth={2} aria-hidden="true" />
                  <span>Kembali</span>
                </Button>
              </div>
            </Card>
          ) : (
            <div className="relative">
              <canvas
                ref={canvasRef}
                aria-label={`Halaman ${page} dari ${totalPages}`}
                className="block bg-white shadow-sm rounded-[4px] border border-[var(--beige)]"
              />
              {rendering ? (
                <span
                  role="status"
                  aria-live="polite"
                  className="sr-only"
                >
                  Merender halaman {page}...
                </span>
              ) : null}
            </div>
          )}
        </div>
      </div>

      {/* Bilah bawah ringkas */}
      <footer className="shrink-0 px-3 py-2 pb-[calc(8px+env(safe-area-inset-bottom,0px))] bg-[var(--card-surface)] border-t border-[var(--beige)] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <IconButton
            size="sm"
            variant="beige"
            onClick={() => goToPage(pageRef.current - 1)}
            disabled={loading || Boolean(errorMsg) || page <= 1}
            aria-label="Halaman sebelumnya"
          >
            <ChevronLeft size={16} strokeWidth={2} aria-hidden="true" />
          </IconButton>

          <form
            onSubmit={handleJumpSubmit}
            className="flex items-center gap-1.5"
          >
            <label htmlFor="reader-page-jump" className="sr-only">
              Lompat ke halaman
            </label>
            <input
              id="reader-page-jump"
              type="number"
              min={1}
              max={Math.max(1, totalPages)}
              inputMode="numeric"
              value={jumpInput}
              disabled={loading || Boolean(errorMsg) || totalPages <= 0}
              onChange={(e) => setJumpInput(e.target.value)}
              onBlur={() => {
                const parsed = Number(jumpInput.trim());
                if (Number.isFinite(parsed) && parsed >= 1 && parsed <= totalPages) {
                  goToPage(parsed);
                } else {
                  setJumpInput(String(page));
                }
              }}
              className="w-14 h-8 px-2 text-center text-xs font-semibold tabular-nums rounded-[var(--radius-control)] border border-[var(--ink-50)] bg-[var(--cream)] text-[var(--ink)]"
            />
            <span className="text-xs text-[var(--ink-70)] tabular-nums">
              / {totalPages || '-'}
            </span>
          </form>

          <IconButton
            size="sm"
            variant="beige"
            onClick={() => goToPage(pageRef.current + 1)}
            disabled={loading || Boolean(errorMsg) || page >= totalPages}
            aria-label="Halaman berikutnya"
          >
            <ChevronRight size={16} strokeWidth={2} aria-hidden="true" />
          </IconButton>
        </div>

        <div className="flex items-center gap-1.5">
          <IconButton
            size="sm"
            variant="beige"
            onClick={() =>
              setZoom((z) => Math.max(MIN_ZOOM, Number((z - ZOOM_STEP).toFixed(2))))
            }
            disabled={loading || Boolean(errorMsg) || zoom <= MIN_ZOOM}
            aria-label="Perkecil zoom"
          >
            <ZoomOut size={15} strokeWidth={2} aria-hidden="true" />
          </IconButton>
          <span className="text-xs font-semibold text-[var(--ink-70)] tabular-nums min-w-[3.25rem] text-center">
            {Math.round(zoom * 100)}%
          </span>
          <IconButton
            size="sm"
            variant="beige"
            onClick={() =>
              setZoom((z) => Math.min(MAX_ZOOM, Number((z + ZOOM_STEP).toFixed(2))))
            }
            disabled={loading || Boolean(errorMsg) || zoom >= MAX_ZOOM}
            aria-label="Perbesar zoom"
          >
            <ZoomIn size={15} strokeWidth={2} aria-hidden="true" />
          </IconButton>
        </div>
      </footer>
    </div>
  );
}
