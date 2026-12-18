import type { Book, BookNote, BookStatus, ProgressLog, YearlyGoal } from '../types';
import {
  addDaysYmd,
  daysAgo,
  diffDays,
  formatRelativeDateId,
  getCurrentWeekDates,
  getYearProgressInfo,
  isValidYmd,
  today,
  toLocalYmd,
} from './dateHelpers';
import {
  calculateReadingStreak,
  getStreakStatusLabel,
  type StreakSummary,
  type StreakStatusLabel,
} from './streakLogic';

export interface LogMutationOutcome {
  book: Book;
  logs: ProgressLog[];
  suggestMarkRead: boolean;
  suggestedFinishedAt: string | null;
}

export interface StatusChangeCheck {
  requiresConfirmation: boolean;
  confirmReason: 'revert_to_want' | 'fill_full_progress' | null;
  confirmMessage: string | null;
}

export const STATUS_LABELS: Record<BookStatus, string> = {
  want: 'Want to Read',
  reading: 'Reading',
  paused: 'Paused',
  read: 'Read',
};

export function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function clampPage(page: number, totalPages: number): number {
  if (!Number.isFinite(page)) return 0;
  return Math.max(0, Math.min(totalPages, Math.round(page)));
}

export function sortLogsChronological(logs: readonly ProgressLog[]): ProgressLog[] {
  return [...logs].sort((a, b) => {
    const byDate = a.date.localeCompare(b.date);
    if (byDate !== 0) return byDate;
    const byCreated = a.createdAt.localeCompare(b.createdAt);
    if (byCreated !== 0) return byCreated;
    return a.id.localeCompare(b.id);
  });
}

/**
 * Menghitung ulang seluruh rangkaian log (percent, pagesRead, isCorrection) secara kronologis.
 * Mengizinkan beberapa log di tanggal yang sama dan menandai koreksi bila halaman/persen turun.
 */
export function recomputeLogSeries(
  logs: readonly ProgressLog[],
  totalPages: number | null
): ProgressLog[] {
  const sorted = sortLogsChronological(logs);
  const hasPages = totalPages !== null && totalPages > 0;
  let prevPage = 0;
  let prevPercent = 0;

  return sorted.map((log) => {
    if (hasPages && log.page !== null) {
      const validPage = clampPage(log.page, totalPages);
      const percent = clampPercent((validPage / totalPages) * 100);
      const isCorrection = validPage < prevPage;
      const pagesRead = Math.max(0, validPage - prevPage);
      prevPage = validPage;
      prevPercent = percent;
      return {
        ...log,
        page: validPage,
        percent,
        pagesRead,
        isCorrection,
      };
    }

    const percent = clampPercent(log.percent);
    const isCorrection = percent < prevPercent;
    prevPercent = percent;
    return {
      ...log,
      page: null,
      percent,
      pagesRead: 0,
      isCorrection,
    };
  });
}

/** Menurunkan currentPage dan percent buku selalu dari log terbaru. */
export function deriveProgressFromLogs(
  logs: readonly ProgressLog[],
  totalPages: number | null
): { currentPage: number; percent: number } {
  if (logs.length === 0) {
    return { currentPage: 0, percent: 0 };
  }
  const recomputed = recomputeLogSeries(logs, totalPages);
  const latest = recomputed[recomputed.length - 1];
  if (!latest) {
    return { currentPage: 0, percent: 0 };
  }
  if (totalPages !== null && totalPages > 0) {
    const currentPage =
      latest.page !== null
        ? clampPage(latest.page, totalPages)
        : clampPage(Math.round((latest.percent / 100) * totalPages), totalPages);
    const percent =
      latest.page !== null
        ? clampPercent((currentPage / totalPages) * 100)
        : clampPercent(latest.percent);
    return { currentPage, percent };
  }
  return { currentPage: 0, percent: clampPercent(latest.percent) };
}

export interface NewProgressInput {
  id: string;
  bookId: string;
  date: string;
  page: number | null;
  percent: number | null;
  note: string;
  createdAt?: string;
}

/** Validasi input log baru sebelum disimpan. */
export function validateLogInput(
  input: NewProgressInput,
  totalPages: number | null
): { ok: true; page: number | null; percent: number } | { ok: false; error: string } {
  if (!isValidYmd(input.date)) {
    return { ok: false, error: 'Tanggal log tidak valid.' };
  }
  if (totalPages !== null && totalPages > 0) {
    if (input.page === null || !Number.isFinite(input.page)) {
      return { ok: false, error: 'Masukkan nomor halaman saat ini.' };
    }
    const pageInt = Math.round(input.page);
    if (pageInt < 0 || pageInt > totalPages) {
      return {
        ok: false,
        error: `Halaman harus antara 0 sampai ${totalPages}.`,
      };
    }
    return {
      ok: true,
      page: pageInt,
      percent: clampPercent((pageInt / totalPages) * 100),
    };
  }

  if (input.percent === null || !Number.isFinite(input.percent)) {
    return { ok: false, error: 'Masukkan persentase progres (0 sampai 100).' };
  }
  const pctInt = Math.round(input.percent);
  if (pctInt < 0 || pctInt > 100) {
    return { ok: false, error: 'Persentase harus antara 0 sampai 100.' };
  }
  return { ok: true, page: null, percent: pctInt };
}

/**
 * Menambahkan log baru, menghitung ulang rangkaian log dan progres buku,
 * serta menerapkan aturan transisi status otomatis (kecuali 100% yang perlu konfirmasi).
 */
export function addProgressLogToBook(
  book: Book,
  existingLogs: readonly ProgressLog[],
  input: NewProgressInput,
  nowIso: string = new Date().toISOString()
): LogMutationOutcome {
  const validated = validateLogInput(input, book.totalPages);
  if (!validated.ok) {
    throw new Error(validated.error);
  }

  const hadLogsBefore = existingLogs.length > 0;
  const newLog: ProgressLog = {
    id: input.id,
    bookId: book.id,
    date: input.date,
    page: validated.page,
    percent: validated.percent,
    pagesRead: 0,
    isCorrection: false,
    note: input.note.trim(),
    createdAt: input.createdAt ?? nowIso,
  };

  const recomputed = recomputeLogSeries([...existingLogs, newLog], book.totalPages);
  const derived = deriveProgressFromLogs(recomputed, book.totalPages);

  let nextStatus: BookStatus = book.status;
  let nextStartedAt = book.startedAt;

  if (book.status === 'want' && !hadLogsBefore) {
    nextStatus = 'reading';
    nextStartedAt = input.date;
  } else if (book.status === 'want') {
    nextStatus = 'reading';
    nextStartedAt = nextStartedAt ?? input.date;
  } else if (book.status === 'paused') {
    nextStatus = 'reading';
    nextStartedAt = nextStartedAt ?? input.date;
  }

  const latest = recomputed[recomputed.length - 1];
  const suggestMarkRead = derived.percent >= 100 && nextStatus !== 'read';

  return {
    book: {
      ...book,
      status: nextStatus,
      startedAt: nextStartedAt,
      currentPage: derived.currentPage,
      percent: derived.percent,
      updatedAt: nowIso,
    },
    logs: recomputed,
    suggestMarkRead,
    suggestedFinishedAt: suggestMarkRead ? (latest?.date ?? input.date) : null,
  };
}

/**
 * Menghitung ulang progres buku setelah log diedit atau dihapus.
 * Tidak mengubah status Read secara diam-diam.
 */
export function recalculateBookAfterLogMutation(
  book: Book,
  updatedLogs: readonly ProgressLog[],
  nowIso: string = new Date().toISOString()
): LogMutationOutcome {
  const recomputed = recomputeLogSeries(updatedLogs, book.totalPages);
  const derived = deriveProgressFromLogs(recomputed, book.totalPages);
  const latest = recomputed[recomputed.length - 1];
  const suggestMarkRead = derived.percent >= 100 && book.status !== 'read';

  return {
    book: {
      ...book,
      currentPage: derived.currentPage,
      percent: derived.percent,
      updatedAt: nowIso,
    },
    logs: recomputed,
    suggestMarkRead,
    suggestedFinishedAt: suggestMarkRead ? (latest?.date ?? today()) : null,
  };
}

/** Menghitung ulang log & progres saat totalPages buku diubah di editor. */
export function recalculateBookForTotalPages(
  book: Book,
  existingLogs: readonly ProgressLog[],
  newTotalPages: number | null,
  nowIso: string = new Date().toISOString()
): { book: Book; logs: ProgressLog[] } {
  const normalizedTotal =
    newTotalPages !== null && Number.isFinite(newTotalPages) && newTotalPages > 0
      ? Math.round(newTotalPages)
      : null;
  const recomputed = recomputeLogSeries(existingLogs, normalizedTotal);
  const derived = deriveProgressFromLogs(recomputed, normalizedTotal);

  return {
    book: {
      ...book,
      totalPages: normalizedTotal,
      currentPage: derived.currentPage,
      percent: derived.percent,
      updatedAt: nowIso,
    },
    logs: recomputed,
  };
}

/** Mengecek apakah perubahan status manual membutuhkan dialog konfirmasi pengguna. */
export function checkManualStatusChange(
  book: Book,
  nextStatus: BookStatus
): StatusChangeCheck {
  if (nextStatus === book.status) {
    return {
      requiresConfirmation: false,
      confirmReason: null,
      confirmMessage: null,
    };
  }

  if (
    nextStatus === 'want' &&
    (book.status === 'reading' || book.status === 'read')
  ) {
    return {
      requiresConfirmation: true,
      confirmReason: 'revert_to_want',
      confirmMessage:
        'Kembalikan status buku ke Want to Read? Riwayat log bacaan tidak akan dihapus.',
    };
  }

  if (nextStatus === 'read' && book.percent < 100) {
    return {
      requiresConfirmation: true,
      confirmReason: 'fill_full_progress',
      confirmMessage:
        'Tandai buku selesai dibaca (Read) dan isi progres menjadi 100%?',
    };
  }

  return {
    requiresConfirmation: false,
    confirmReason: null,
    confirmMessage: null,
  };
}

/** Menerapkan perubahan status manual tanpa menghapus log yang sudah ada. */
export function applyManualStatusChange(
  book: Book,
  nextStatus: BookStatus,
  options?: {
    fillFullProgress?: boolean;
    date?: string;
    nowIso?: string;
  }
): Book {
  const refDate = options?.date ?? today();
  const nowIso = options?.nowIso ?? new Date().toISOString();

  if (nextStatus === 'reading') {
    return {
      ...book,
      status: 'reading',
      startedAt: book.startedAt ?? refDate,
      updatedAt: nowIso,
    };
  }

  if (nextStatus === 'read') {
    const fillFull = options?.fillFullProgress ?? false;
    const nextPercent = fillFull ? 100 : book.percent;
    const nextCurrentPage =
      fillFull && book.totalPages !== null && book.totalPages > 0
        ? book.totalPages
        : book.currentPage;

    return {
      ...book,
      status: 'read',
      percent: nextPercent,
      currentPage: nextCurrentPage,
      startedAt: book.startedAt ?? refDate,
      finishedAt: book.finishedAt ?? refDate,
      updatedAt: nowIso,
    };
  }

  return {
    ...book,
    status: nextStatus,
    updatedAt: nowIso,
  };
}

/** Menjumlahkan pagesRead per tanggal (mendukung beberapa log pada tanggal yang sama). */
export function aggregatePagesReadByDate(
  logs: readonly ProgressLog[]
): Record<string, number> {
  const totals: Record<string, number> = {};
  for (const log of logs) {
    if (!isValidYmd(log.date)) continue;
    totals[log.date] = (totals[log.date] ?? 0) + Math.max(0, log.pagesRead);
  }
  return totals;
}

/** Membuat ID unik baru untuk buku, log, atau catatan. */
export function createId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().slice(0, 12)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/** Menormalkan teks untuk pencarian (tanpa pembeda huruf besar/kecil dan tanpa tanda aksen). */
export function normalizeSearchText(text: string): string {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function matchesBookQuery(
  book: Pick<Book, 'title' | 'author'>,
  rawQuery: string
): boolean {
  const q = normalizeSearchText(rawQuery);
  if (!q) return true;
  return (
    normalizeSearchText(book.title).includes(q) ||
    normalizeSearchText(book.author).includes(q)
  );
}

export interface CoverPlaceholderColors {
  bg: string;
  text: string;
  border: string;
}

const COVER_VARIANTS: readonly CoverPlaceholderColors[] = [
  { bg: 'var(--beige)', text: 'var(--ink)', border: 'var(--ink-15)' },
  { bg: 'var(--terracotta)', text: 'var(--ink)', border: 'var(--ink-15)' },
  { bg: 'var(--ink)', text: 'var(--cream)', border: 'var(--ink)' },
] as const;

/** Memilih pasangan warna solid dari palet secara deterministik berdasarkan hash judul. */
export function getCoverPlaceholderColors(title: string): CoverPlaceholderColors {
  const text = (title || 'follion').trim().toLowerCase();
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) {
    hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
  }
  return COVER_VARIANTS[hash % COVER_VARIANTS.length] ?? COVER_VARIANTS[0]!;
}

/** Memilih warna solid dari palet secara deterministik berdasarkan hash judul. */
export function getCoverPaletteColor(title: string): string {
  return getCoverPlaceholderColors(title).bg;
}

/** Mengambil maksimal 2 inisial huruf/angka dari judul buku untuk placeholder sampul. */
export function getTitleInitials(title: string): string {
  const words = String(title || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return 'BK';
  if (words.length === 1) {
    return words[0]!.slice(0, 2).toUpperCase();
  }
  const first = words[0]!.charAt(0);
  const second = words[1]!.charAt(0);
  return `${first}${second}`.toUpperCase();
}

export interface YearlyGoalSummary {
  year: number;
  finishedThisYear: number;
  target: number | null;
  percent: number | null;
  statusLabel: string | null;
}

/** Menghitung ringkasan buku selesai tahun berjalan dibanding target tahunan. */
export function computeYearlyGoalSummary(
  books: readonly Book[],
  yearlyGoal: YearlyGoal | null | undefined,
  referenceDate: string = today()
): YearlyGoalSummary {
  const { year, dayOfYear, totalDaysInYear } = getYearProgressInfo(referenceDate);
  const yearPrefix = `${year}-`;

  const finishedThisYear = books.filter((b) => {
    if (b.status !== 'read') return false;
    if (b.finishedAt) return b.finishedAt.startsWith(yearPrefix);
    return b.updatedAt.startsWith(yearPrefix);
  }).length;

  const target =
    yearlyGoal && yearlyGoal.year === year && yearlyGoal.target > 0
      ? yearlyGoal.target
      : null;

  if (target === null) {
    return {
      year,
      finishedThisYear,
      target: null,
      percent: null,
      statusLabel: null,
    };
  }

  const percent = Math.min(100, Math.round((finishedThisYear / target) * 100));
  const expectedByNow = target * (dayOfYear / Math.max(1, totalDaysInYear));
  const diff = finishedThisYear - expectedByNow;

  let statusLabel: string;
  if (finishedThisYear >= target) {
    statusLabel = 'Target tercapai';
  } else if (diff >= 0) {
    statusLabel = 'Sesuai jalur';
  } else {
    const behind = Math.max(1, Math.ceil(-diff));
    statusLabel = `Tertinggal ${behind} buku`;
  }

  return {
    year,
    finishedThisYear,
    target,
    percent,
    statusLabel,
  };
}

export interface FinishEstimate {
  estimatedDate: string;
  avgPagesPerDay: number;
}

/**
 * Memperkirakan tanggal selesai berdasarkan rata-rata halaman per hari dalam 14 hari terakhir
 * (pembagi: jumlah hari sejak log pertama buku itu, min 1, maks 14).
 */
export function estimateBookFinish(
  book: Book,
  bookLogs: readonly ProgressLog[],
  referenceDate: string = today()
): FinishEstimate | null {
  if (!book.totalPages || book.totalPages <= 0) return null;
  const remaining = book.totalPages - book.currentPage;
  if (remaining <= 0) return null;

  const validLogs = bookLogs.filter(
    (log) => isValidYmd(log.date) && log.date <= referenceDate
  );
  if (validLogs.length === 0) return null;

  let firstDate = validLogs[0]!.date;
  for (const log of validLogs) {
    if (log.date < firstDate) firstDate = log.date;
  }

  const windowStart = daysAgo(13, referenceDate);
  let pagesIn14Days = 0;
  for (const log of validLogs) {
    if (log.date >= windowStart && log.date <= referenceDate) {
      pagesIn14Days += Math.max(0, log.pagesRead);
    }
  }

  const divisor = Math.max(1, Math.min(14, diffDays(firstDate, referenceDate) + 1));
  const avgPagesPerDay = pagesIn14Days / divisor;
  if (avgPagesPerDay <= 0) return null;

  const daysNeeded = Math.ceil(remaining / avgPagesPerDay);
  if (!Number.isFinite(daysNeeded) || daysNeeded <= 0 || daysNeeded > 365) {
    return null;
  }

  return {
    estimatedDate: addDaysYmd(referenceDate, daysNeeded),
    avgPagesPerDay,
  };
}

export interface WeeklyBarDay {
  date: string;
  shortLabel: string;
  fullLabel: string;
  isToday: boolean;
  pages: number;
  hasLog: boolean;
}

export interface WeeklyReadingSummary {
  totalPages: number;
  maxPages: number;
  days: WeeklyBarDay[];
}

/** Mengagregasi aktivitas membaca Senin sampai Minggu untuk minggu berjalan. */
export function computeWeeklyReadingBars(
  logs: readonly ProgressLog[],
  referenceDate: string = today()
): WeeklyReadingSummary {
  const weekDates = getCurrentWeekDates(referenceDate);
  const pagesByDate = aggregatePagesReadByDate(logs);
  const activeDates = new Set<string>();
  for (const log of logs) {
    if (isValidYmd(log.date)) activeDates.add(log.date);
  }

  const days: WeeklyBarDay[] = weekDates.map((d) => ({
    date: d.date,
    shortLabel: d.shortLabel,
    fullLabel: d.fullLabel,
    isToday: d.isToday,
    pages: pagesByDate[d.date] ?? 0,
    hasLog: activeDates.has(d.date),
  }));

  const totalPages = days.reduce((sum, d) => sum + d.pages, 0);
  const maxPages = Math.max(1, ...days.map((d) => d.pages));
  return { totalPages, maxPages, days };
}

/** Memilih satu kutipan secara deterministik berdasarkan tanggal (utamakan favorit). */
export function pickQuoteOfTheDay(
  notes: readonly BookNote[],
  referenceDate: string = today()
): BookNote | null {
  const quotes = notes.filter(
    (n) => n.type === 'quote' && n.text.trim().length > 0
  );
  if (quotes.length === 0) return null;

  const favorites = quotes.filter((q) => q.favorite);
  const pool = [...(favorites.length > 0 ? favorites : quotes)].sort(
    (a, b) =>
      a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)
  );

  let hash = 0;
  for (let i = 0; i < referenceDate.length; i += 1) {
    hash = (hash * 31 + referenceDate.charCodeAt(i)) >>> 0;
  }

  return pool[hash % pool.length] ?? pool[0] ?? null;
}

export interface RecentActivityItem {
  id: string;
  kind: 'progress' | 'note' | 'quote';
  bookId: string;
  bookTitle: string;
  date: string;
  relativeDate: string;
  summary: string;
  detail: string;
}

/** Menggabungkan log progres, catatan, dan kutipan terbaru (maksimal limit entri). */
export function buildRecentActivity(
  books: readonly Book[],
  logs: readonly ProgressLog[],
  notes: readonly BookNote[],
  limit: number = 5,
  referenceDate: string = today()
): RecentActivityItem[] {
  const titleMap = new Map<string, string>();
  for (const b of books) titleMap.set(b.id, b.title);

  const combined: Array<RecentActivityItem & { sortKey: string }> = [];

  for (const log of logs) {
    if (!isValidYmd(log.date)) continue;
    const bookTitle = titleMap.get(log.bookId);
    if (!bookTitle) continue;
    const summary =
      log.page !== null
        ? `Halaman ${log.page} (${log.percent}%)${
            log.pagesRead > 0 ? ` (+${log.pagesRead} hal.)` : ''
          }`
        : `Progres ${log.percent}%`;
    combined.push({
      id: `log_${log.id}`,
      kind: 'progress',
      bookId: log.bookId,
      bookTitle,
      date: log.date,
      relativeDate: formatRelativeDateId(log.date, referenceDate),
      summary,
      detail: log.note,
      sortKey: `${log.date}|${log.createdAt}`,
    });
  }

  for (const note of notes) {
    const bookTitle = titleMap.get(note.bookId);
    if (!bookTitle) continue;
    const localDate = toLocalYmd(new Date(note.createdAt));
    combined.push({
      id: `note_${note.id}`,
      kind: note.type === 'quote' ? 'quote' : 'note',
      bookId: note.bookId,
      bookTitle,
      date: localDate,
      relativeDate: formatRelativeDateId(localDate, referenceDate),
      summary: note.type === 'quote' ? 'Kutipan' : 'Catatan',
      detail: note.text,
      sortKey: `${localDate}|${note.createdAt}`,
    });
  }

  combined.sort((a, b) => b.sortKey.localeCompare(a.sortKey));
  return combined.slice(0, limit).map(({ sortKey: _ignored, ...rest }) => rest);
}

/** Menghasilkan satu baris konteks di header dashboard. */
export function buildDashboardContextLine(params: {
  totalBooks: number;
  readingCount: number;
  pagesToday: number;
  loggedToday: boolean;
  currentStreak: number;
}): string {
  if (params.totalBooks === 0) {
    return 'Tambahkan buku pertamamu.';
  }
  if (params.loggedToday) {
    if (params.pagesToday > 0) {
      return `Hari ini kamu sudah membaca ${params.pagesToday} halaman.`;
    }
    return 'Hari ini kamu sudah mencatat progres bacaan.';
  }
  if (params.currentStreak > 0) {
    return `Streak ${params.currentStreak} hari. Catat bacaan hari ini supaya tidak putus.`;
  }
  if (params.readingCount > 0) {
    return 'Belum ada catatan hari ini.';
  }
  return 'Pilih buku berikutnya dari daftarmu.';
}

export interface FullStatsSummary {
  goalSummary: YearlyGoalSummary;
  pagesLast30: number;
  streak: StreakSummary;
  streakStatusLabel: StreakStatusLabel;
  statusCounts: Record<BookStatus, number>;
  weeklyBars: Array<{
    index: number;
    startDate: string;
    endDate: string;
    label: string;
    pages: number;
  }>;
  maxWeeklyPages: number;
}

/** Menghitung ringkasan statistik bersama untuk StatsScreen dan Dashboard. */
export function computeStatsSummary(
  books: readonly Book[],
  logs: readonly ProgressLog[],
  yearlyGoal: YearlyGoal | null | undefined,
  referenceDate: string = today()
): FullStatsSummary {
  const goalSummary = computeYearlyGoalSummary(books, yearlyGoal, referenceDate);
  const pagesByDate = aggregatePagesReadByDate(logs);

  let pagesLast30 = 0;
  for (let i = 0; i < 30; i += 1) {
    const d = daysAgo(i, referenceDate);
    pagesLast30 += pagesByDate[d] ?? 0;
  }

  const streak = calculateReadingStreak(logs, referenceDate);
  const streakStatusLabel = getStreakStatusLabel(streak);

  const statusCounts: Record<BookStatus, number> = {
    want: 0,
    reading: 0,
    paused: 0,
    read: 0,
  };
  for (const b of books) {
    statusCounts[b.status] += 1;
  }

  const weeklyBars: FullStatsSummary['weeklyBars'] = [];
  for (let w = 11; w >= 0; w -= 1) {
    const endOffset = w * 7;
    const startOffset = endOffset + 6;
    const startDate = daysAgo(startOffset, referenceDate);
    const endDate = daysAgo(endOffset, referenceDate);
    let pages = 0;
    for (let d = endOffset; d <= startOffset; d += 1) {
      const ymd = daysAgo(d, referenceDate);
      pages += pagesByDate[ymd] ?? 0;
    }
    const shortParts = startDate.split('-');
    const shortLabel = `${shortParts[2]}/${shortParts[1]}`;
    weeklyBars.push({
      index: 12 - w,
      startDate,
      endDate,
      label: shortLabel,
      pages,
    });
  }

  const maxWeeklyPages = Math.max(1, ...weeklyBars.map((b) => b.pages));

  return {
    goalSummary,
    pagesLast30,
    streak,
    streakStatusLabel,
    statusCounts,
    weeklyBars,
    maxWeeklyPages,
  };
}
