import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import gsap from 'gsap';
import { Check, Copy, Plus, Star } from 'lucide-react';
import type { Book, BookNote, NoteType, ProgressLog } from '../types';
import {
  DatabaseError,
  getAllBooks,
  getAllNotes,
  getAllProgressLogs,
} from '../db/indexedDB';
import { useOnStoresChange } from '../db/dbEvents';
import { normalizeSearchText } from '../utils/bookHelpers';
import { formatDateId, toLocalYmd } from '../utils/dateHelpers';
import { navigate } from '../utils/router';
import { CoverImage } from './CoverImage';
import { SearchInput, Select } from './FormFields';
import { NoteFormModal } from './NoteFormModal';
import { Button, Card, EmptyState } from './UI';

type JournalFilter = 'all' | NoteType;

type TimelineItem =
  | {
      kind: 'note';
      id: string;
      bookId: string;
      date: string;
      sortKey: string;
      note: BookNote;
    }
  | {
      kind: 'progress';
      id: string;
      bookId: string;
      date: string;
      sortKey: string;
      log: ProgressLog;
    };

export function JournalScreen() {
  const containerRef = useRef<HTMLElement | null>(null);
  const [books, setBooks] = useState<Book[]>([]);
  const [notes, setNotes] = useState<BookNote[]>([]);
  const [logs, setLogs] = useState<ProgressLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [typeFilter, setTypeFilter] = useState<JournalFilter>('all');
  const [bookFilter, setBookFilter] = useState<string>('all');
  const [query, setQuery] = useState('');
  const [includeProgress, setIncludeProgress] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [addModalOpen, setAddModalOpen] = useState(false);

  const loadData = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setErrorMsg(null);
    try {
      const [allBooks, allNotes, allLogs] = await Promise.all([
        getAllBooks(),
        getAllNotes(),
        getAllProgressLogs(),
      ]);
      setBooks(allBooks);
      setNotes(allNotes);
      setLogs(allLogs);
    } catch (err) {
      if (err instanceof DatabaseError) {
        setErrorMsg(err.userMessage);
      } else {
        setErrorMsg('Gagal memuat jurnal membaca.');
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  useOnStoresChange(['books', 'notes', 'progressLogs'], () => {
    void loadData(true);
  });

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const tween = gsap.fromTo(
      el,
      { opacity: 0, y: 6 },
      { opacity: 1, y: 0, duration: 0.2, ease: 'power2.out' }
    );
    return () => {
      tween.kill();
    };
  }, []);

  const bookMap = useMemo(() => {
    const map = new Map<string, Book>();
    for (const b of books) map.set(b.id, b);
    return map;
  }, [books]);

  const groupedTimeline = useMemo(() => {
    const normalizedQuery = normalizeSearchText(query);
    const items: TimelineItem[] = [];

    for (const note of notes) {
      if (typeFilter !== 'all' && note.type !== typeFilter) continue;
      if (bookFilter !== 'all' && note.bookId !== bookFilter) continue;
      const book = bookMap.get(note.bookId);
      if (normalizedQuery) {
        const hay = `${normalizeSearchText(note.text)} ${normalizeSearchText(
          book?.title ?? ''
        )}`;
        if (!hay.includes(normalizedQuery)) continue;
      }
      const localDate = toLocalYmd(new Date(note.createdAt));
      items.push({
        kind: 'note',
        id: `note_${note.id}`,
        bookId: note.bookId,
        date: localDate,
        sortKey: `${localDate}|${note.createdAt}`,
        note,
      });
    }

    if (includeProgress) {
      for (const log of logs) {
        if (bookFilter !== 'all' && log.bookId !== bookFilter) continue;
        const book = bookMap.get(log.bookId);
        if (normalizedQuery) {
          const hay = `${normalizeSearchText(log.note)} ${normalizeSearchText(
            book?.title ?? ''
          )}`;
          if (!hay.includes(normalizedQuery)) continue;
        }
        items.push({
          kind: 'progress',
          id: `log_${log.id}`,
          bookId: log.bookId,
          date: log.date,
          sortKey: `${log.date}|${log.createdAt}`,
          log,
        });
      }
    }

    items.sort((a, b) => b.sortKey.localeCompare(a.sortKey));

    const groups: Array<{ date: string; items: TimelineItem[] }> = [];
    for (const item of items) {
      const last = groups[groups.length - 1];
      if (last && last.date === item.date) {
        last.items.push(item);
      } else {
        groups.push({ date: item.date, items: [item] });
      }
    }

    return groups;
  }, [notes, logs, includeProgress, typeFilter, bookFilter, query, bookMap]);

  async function handleCopyQuote(note: BookNote) {
    try {
      await navigator.clipboard.writeText(note.text);
      setCopiedId(note.id);
      window.setTimeout(() => {
        setCopiedId((curr) => (curr === note.id ? null : curr));
      }, 1800);
    } catch {
      setErrorMsg('Clipboard tidak tersedia pada peramban ini.');
    }
  }

  return (
    <section ref={containerRef} className="page-stack">
      <header className="flex flex-wrap items-center justify-between gap-2.5">
        <div>
          <h1 className="page-title">
            Jurnal Membaca
          </h1>
          <p className="text-xs text-[var(--ink-70)] m-0 mt-0.5">
            Catatan, kutipan, dan riwayat bacaan dari seluruh buku.
          </p>
        </div>

        <Button
          onClick={() => setAddModalOpen(true)}
          disabled={books.length === 0}
        >
          <Plus size={16} strokeWidth={2} aria-hidden="true" />
          <span>Tambah Catatan</span>
        </Button>
      </header>

      <div className="space-y-2.5 pb-3 border-b border-[var(--beige)]">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <SearchInput
            id="journal-search"
            label="Cari di dalam catatan dan kutipan"
            value={query}
            onChange={setQuery}
            placeholder="Cari teks catatan atau judul buku..."
          />

          <div>
            <label htmlFor="journal-book-filter" className="sr-only">
              Filter berdasarkan buku
            </label>
            <Select
              id="journal-book-filter"
              value={bookFilter}
              onChange={(e) => setBookFilter(e.target.value)}
              aria-label="Filter berdasarkan buku"
            >
              <option value="all">Semua buku</option>
              {books.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.title}
                </option>
              ))}
            </Select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-1.5 py-1">
            {(
              [
                { key: 'all', label: 'Semua' },
                { key: 'note', label: 'Catatan' },
                { key: 'quote', label: 'Kutipan' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => setTypeFilter(opt.key)}
                aria-pressed={typeFilter === opt.key}
                className="chip-btn"
              >
                {opt.label}
              </button>
            ))}
          </div>

          <label className="touch-expand inline-flex items-center gap-2 text-xs font-medium text-[var(--ink)] cursor-pointer select-none py-1">
            <input
              type="checkbox"
              checked={includeProgress}
              onChange={(e) => setIncludeProgress(e.target.checked)}
              className="w-4 h-4 accent-[var(--ink)]"
            />
            <span>Tampilkan entri progres membaca</span>
          </label>
        </div>
      </div>

      {errorMsg ? (
        <p role="alert" className="alert-banner-terracotta m-0 font-semibold">
          {errorMsg}
        </p>
      ) : null}

      {loading ? (
        <p className="text-[13px] text-[var(--ink-70)] py-4 m-0">
          Memuat jurnal...
        </p>
      ) : books.length === 0 ? (
        <EmptyState
          message="Tambahkan buku terlebih dahulu di menu Buku untuk mulai menulis jurnal."
          longText
          action={
            <Button
              variant="secondary"
              size="sm"
              onClick={() => navigate('/books')}
            >
              Buka Daftar Buku
            </Button>
          }
        />
      ) : groupedTimeline.length === 0 ? (
        <EmptyState message="Belum ada entri jurnal yang cocok dengan filter saat ini." />
      ) : (
        <div className="space-y-4">
          {groupedTimeline.map((group) => (
            <div key={group.date}>
              <h2 className="text-xs font-bold text-[var(--ink-70)] m-0 mb-2">
                {formatDateId(group.date, 'long')}
              </h2>

              <div className="space-y-2.5">
                {group.items.map((item) => {
                  const book = bookMap.get(item.bookId);
                  const bookTitle = book?.title ?? 'Buku tidak ditemukan';

                  if (item.kind === 'note') {
                    const note = item.note;
                    return (
                      <Card
                        key={item.id}
                        as="article"
                        className="flex items-start gap-3"
                      >
                        <button
                          type="button"
                          onClick={() =>
                            navigate(`/book/${encodeURIComponent(item.bookId)}`)
                          }
                          aria-label={`Buka detail ${bookTitle}`}
                          className="shrink-0 bg-transparent border-0 p-0 cursor-pointer rounded-[var(--radius-sm)]"
                        >
                          <CoverImage
                            bookId={item.bookId}
                            title={bookTitle}
                            imageVersion={book?.imageVersion}
                            updatedAt={book?.updatedAt}
                            lazy
                            size="sm"
                            className="w-9 aspect-[2/3]"
                          />
                        </button>

                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                navigate(`/book/${encodeURIComponent(item.bookId)}`)
                              }
                              className="font-serif text-[13px] font-bold text-[var(--ink)] bg-transparent border-0 p-0 text-left hover:underline cursor-pointer"
                            >
                              {bookTitle}
                            </button>

                            <div className="flex items-center gap-1.5">
                              <span
                                className={`text-[11px] font-semibold px-2 py-0.5 rounded-[var(--radius-sm)] text-[var(--ink)] ${
                                  note.type === 'quote'
                                    ? 'bg-[var(--terracotta)]'
                                    : 'bg-[var(--beige)]'
                                }`}
                              >
                                {note.type === 'quote' ? 'Kutipan' : 'Catatan'}
                              </span>
                              {note.page != null ? (
                                <span className="text-xs text-[var(--ink-70)] tabular-nums">
                                  hal. {note.page}
                                </span>
                              ) : null}
                              {note.favorite ? (
                                <Star
                                  size={14}
                                  strokeWidth={2}
                                  fill="currentColor"
                                  aria-label="Favorit"
                                  className="text-[var(--ink)]"
                                />
                              ) : null}
                            </div>
                          </div>

                          <p
                            className={`text-[13px] text-[var(--ink)] m-0 mt-1.5 whitespace-pre-line leading-relaxed ${
                              note.type === 'quote'
                                ? 'font-serif border-l-2 border-[var(--terracotta)] pl-3 italic'
                                : ''
                            }`}
                          >
                            {note.text}
                          </p>

                          {note.type === 'quote' ? (
                            <div className="mt-3">
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => void handleCopyQuote(note)}
                              >
                                {copiedId === note.id ? (
                                  <>
                                    <Check size={14} strokeWidth={2} aria-hidden="true" />
                                    <span>Tersalin</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy size={14} strokeWidth={2} aria-hidden="true" />
                                    <span>Salin Kutipan</span>
                                  </>
                                )}
                              </Button>
                            </div>
                          ) : null}
                        </div>
                      </Card>
                    );
                  }

                  const log = item.log;
                  return (
                    <Card
                      key={item.id}
                      as="article"
                      tone="beige"
                      padding="sm"
                      className="flex items-start gap-3"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          navigate(`/book/${encodeURIComponent(item.bookId)}`)
                        }
                        aria-label={`Buka detail ${bookTitle}`}
                        className="shrink-0 bg-transparent border-0 p-0 cursor-pointer rounded-[var(--radius-sm)]"
                      >
                        <CoverImage
                          bookId={item.bookId}
                          title={bookTitle}
                          imageVersion={book?.imageVersion}
                          updatedAt={book?.updatedAt}
                          lazy
                          size="sm"
                          className="w-9 aspect-[2/3]"
                        />
                      </button>

                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              navigate(`/book/${encodeURIComponent(item.bookId)}`)
                            }
                            className="font-serif text-[13px] font-bold text-[var(--ink)] bg-transparent border-0 p-0 text-left hover:underline cursor-pointer"
                          >
                            {bookTitle}
                          </button>

                          <span className="text-[11px] font-semibold px-2 py-0.5 rounded-[var(--radius-sm)] bg-[var(--ink)] text-[var(--cream)]">
                            Progres
                          </span>
                        </div>

                        <p className="text-xs font-semibold text-[var(--ink)] m-0 tabular-nums">
                          {log.page !== null
                            ? `Mencapai halaman ${log.page} (${log.percent}%)`
                            : `Mencapai ${log.percent}%`}
                          {log.pagesRead > 0 ? ` (+${log.pagesRead} halaman)` : ''}
                        </p>

                        {log.note ? (
                          <p className="text-xs text-[var(--ink-70)] m-0">
                            {log.note}
                          </p>
                        ) : null}
                      </div>
                    </Card>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      <NoteFormModal
        open={addModalOpen}
        books={books}
        onClose={() => setAddModalOpen(false)}
        onSaved={(savedNote) => {
          setAddModalOpen(false);
          setNotes((prev) => [savedNote, ...prev]);
        }}
      />
    </section>
  );
}
