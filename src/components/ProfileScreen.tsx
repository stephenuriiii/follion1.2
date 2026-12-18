import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import gsap from 'gsap';
import { Download, FileSpreadsheet, Smartphone, Trash2, Upload } from 'lucide-react';
import type {
  Book,
  BookCover,
  BookNote,
  BookStatus,
  NoteType,
  ProgressLog,
  ReaderState,
  UserProfile,
  UserPurpose,
  YearlyGoal,
} from '../types';
import {
  DatabaseError,
  deleteAvatar,
  getAllBooks,
  getAllCovers,
  getAllNotes,
  getAllProgressLogs,
  getAllReaderStates,
  getAvatar,
  getPdfStorageSummary,
  getProfile,
  getSetting,
  getYearlyGoal,
  importBackupAtomic,
  resetAllDataAtomic,
  saveAvatar,
  saveProfile,
  saveYearlyGoal,
  setSetting,
  type BackupImportPayload,
} from '../db/indexedDB';
import { useOnStoresChange } from '../db/dbEvents';
import type { UserAvatar } from '../types';
import { clearAllBlobCache } from '../utils/blobUrlCache';
import { clampPercent, STATUS_LABELS } from '../utils/bookHelpers';
import { isValidYmd, today, toLocalYmd } from '../utils/dateHelpers';
import { formatPdfSizeId } from '../utils/pdfHelpers';
import {
  hydrateProfileStore,
  resetProfileStore,
  setStoredProfile,
  updateAvatarInStore,
  useProfile,
} from '../utils/profileStore';
import {
  clearDeferredInstallPrompt,
  getDeferredInstallPrompt,
  isIosDevice,
  isStandaloneMode,
  requestPersistentStorage,
  subscribeInstallPrompt,
} from '../utils/pwa';
import { AvatarPicker } from './AvatarPicker';
import { Modal, ModalFooter } from './Modal';
import { Field, Input, Select } from './FormFields';
import { FIRST_SPLASH_STORAGE_KEY } from './Splash';
import { Button, Card, DescriptionAction } from './UI';

interface ProfileScreenProps {
  profile: UserProfile;
  onProfileUpdated: (next: UserProfile) => void;
  onResetAll: () => void;
}

const APP_VERSION = '1.2.0';
const RESET_CONFIRM_WORD = 'HAPUS';

const PURPOSE_OPTIONS: ReadonlyArray<{ value: UserPurpose; label: string }> = [
  { value: 'daily_log', label: 'Mencatat bacaan harian' },
  { value: 'yearly_goal', label: 'Mengejar target tahunan' },
  { value: 'study_research', label: 'Bahan belajar atau riset' },
  { value: 'collection', label: 'Sekadar koleksi pribadi' },
];

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Gagal membaca blob sampul.'));
    reader.readAsDataURL(blob);
  });
}

function dataUrlToBlob(dataUrl: string): Blob | null {
  try {
    const parts = dataUrl.split(',');
    const header = parts[0];
    const body = parts[1];
    if (!header || !body) return null;
    const match = /^data:(image\/[a-z0-9.+-]+);base64$/i.exec(header);
    if (!match || !match[1]) return null;
    const bin = atob(body);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
    return new Blob([bytes], { type: match[1] });
  } catch {
    return null;
  }
}

function blobToBase64Parts(blob: Blob): Promise<{ mime: string; data: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? '');
      const commaIdx = result.indexOf(',');
      if (commaIdx < 0) {
        reject(new Error('Gagal mengonversi blob ke base64.'));
        return;
      }
      const header = result.slice(0, commaIdx);
      const data = result.slice(commaIdx + 1);
      const mimeMatch = /^data:([^;]+);base64$/i.exec(header);
      resolve({
        mime: blob.type || mimeMatch?.[1] || 'image/jpeg',
        data,
      });
    };
    reader.onerror = () => reject(new Error('Gagal membaca blob foto.'));
    reader.readAsDataURL(blob);
  });
}

function base64PartsToBlob(mime: string, data: string): Blob | null {
  try {
    if (!/^image\/[a-z0-9.+-]+$/i.test(mime)) return null;
    const clean = data.includes(',') ? data.split(',')[1] ?? '' : data;
    if (!clean.trim()) return null;
    const bin = atob(clean);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
  } catch {
    return null;
  }
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const VALID_STATUSES: readonly BookStatus[] = ['want', 'reading', 'paused', 'read'];
const VALID_NOTE_TYPES: readonly NoteType[] = ['note', 'quote'];
const VALID_PURPOSES: readonly UserPurpose[] = [
  'daily_log',
  'yearly_goal',
  'study_research',
  'collection',
];

function validateAndParseBackup(raw: unknown): BackupImportPayload {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Format berkas cadangan tidak valid.');
  }
  const obj = raw as Record<string, unknown>;
  if (obj.app !== undefined && obj.app !== 'follion' && obj.app !== 'bookqu') {
    throw new Error('Berkas cadangan bukan berasal dari Follion.');
  }
  if (!Array.isArray(obj.books)) {
    throw new Error('Berkas cadangan tidak memiliki daftar buku yang valid.');
  }

  const nowIso = new Date().toISOString();
  const books: Book[] = [];
  const bookIds = new Set<string>();

  for (const item of obj.books) {
    if (!item || typeof item !== 'object') {
      throw new Error('Ditemukan data buku yang rusak dalam berkas.');
    }
    const b = item as Record<string, unknown>;
    if (typeof b.id !== 'string' || !b.id.trim() || typeof b.title !== 'string' || !b.title.trim()) {
      throw new Error('Setiap buku harus memiliki id dan judul yang valid.');
    }
    const status: BookStatus = VALID_STATUSES.includes(b.status as BookStatus)
      ? (b.status as BookStatus)
      : 'want';
    const totalPages =
      typeof b.totalPages === 'number' && Number.isFinite(b.totalPages) && b.totalPages > 0
        ? Math.round(b.totalPages)
        : null;
    const currentPage =
      typeof b.currentPage === 'number' && Number.isFinite(b.currentPage) && b.currentPage >= 0
        ? Math.round(b.currentPage)
        : 0;
    const percent = clampPercent(Number(b.percent ?? 0));
    const rating =
      typeof b.rating === 'number' && b.rating >= 1 && b.rating <= 5
        ? Math.round(b.rating)
        : null;
    const year =
      typeof b.year === 'number' && Number.isInteger(b.year) && b.year >= 1000 && b.year <= 2100
        ? b.year
        : null;

    bookIds.add(b.id);
    const hasPdf = typeof b.hasPdf === 'boolean' ? b.hasPdf : false;
    const pdfFileName =
      typeof b.pdfFileName === 'string' && b.pdfFileName.trim()
        ? b.pdfFileName.trim()
        : null;
    const pdfSizeBytes =
      typeof b.pdfSizeBytes === 'number' &&
      Number.isFinite(b.pdfSizeBytes) &&
      b.pdfSizeBytes >= 0
        ? Math.round(b.pdfSizeBytes)
        : null;

    books.push({
      id: b.id,
      title: b.title.trim(),
      author: typeof b.author === 'string' ? b.author : '',
      totalPages,
      genre: typeof b.genre === 'string' ? b.genre : '',
      publisher: typeof b.publisher === 'string' ? b.publisher : '',
      year,
      isbn: typeof b.isbn === 'string' ? b.isbn : '',
      synopsis: typeof b.synopsis === 'string' ? b.synopsis : '',
      status,
      currentPage: totalPages ? Math.min(totalPages, currentPage) : currentPage,
      percent,
      rating,
      startedAt: isValidYmd(b.startedAt as string) ? (b.startedAt as string) : null,
      finishedAt: isValidYmd(b.finishedAt as string) ? (b.finishedAt as string) : null,
      hasPdf,
      pdfFileName,
      pdfSizeBytes,
      createdAt: typeof b.createdAt === 'string' && b.createdAt ? b.createdAt : nowIso,
      updatedAt: typeof b.updatedAt === 'string' && b.updatedAt ? b.updatedAt : nowIso,
    });
  }

  const progressLogs: ProgressLog[] = [];
  if (obj.progressLogs !== undefined) {
    if (!Array.isArray(obj.progressLogs)) {
      throw new Error('Data progressLogs dalam berkas tidak valid.');
    }
    for (const item of obj.progressLogs) {
      if (!item || typeof item !== 'object') continue;
      const l = item as Record<string, unknown>;
      if (
        typeof l.id !== 'string' ||
        !l.id ||
        typeof l.bookId !== 'string' ||
        !bookIds.has(l.bookId) ||
        !isValidYmd(l.date as string)
      ) {
        continue;
      }
      const page =
        typeof l.page === 'number' && Number.isFinite(l.page) && l.page >= 0
          ? Math.round(l.page)
          : null;
      const pagesRead =
        typeof l.pagesRead === 'number' && Number.isFinite(l.pagesRead) && l.pagesRead >= 0
          ? Math.round(l.pagesRead)
          : 0;
      progressLogs.push({
        id: l.id,
        bookId: l.bookId,
        date: l.date as string,
        page,
        percent: clampPercent(Number(l.percent ?? 0)),
        pagesRead,
        isCorrection: Boolean(l.isCorrection),
        note: typeof l.note === 'string' ? l.note : '',
        createdAt: typeof l.createdAt === 'string' && l.createdAt ? l.createdAt : nowIso,
      });
    }
  }

  const notes: BookNote[] = [];
  if (obj.notes !== undefined) {
    if (!Array.isArray(obj.notes)) {
      throw new Error('Data notes dalam berkas tidak valid.');
    }
    for (const item of obj.notes) {
      if (!item || typeof item !== 'object') continue;
      const n = item as Record<string, unknown>;
      if (
        typeof n.id !== 'string' ||
        !n.id ||
        typeof n.bookId !== 'string' ||
        !bookIds.has(n.bookId) ||
        typeof n.text !== 'string' ||
        !n.text.trim()
      ) {
        continue;
      }
      const type: NoteType = VALID_NOTE_TYPES.includes(n.type as NoteType)
        ? (n.type as NoteType)
        : 'note';
      const page =
        typeof n.page === 'number' && Number.isFinite(n.page) && n.page > 0
          ? Math.round(n.page)
          : null;
      notes.push({
        id: n.id,
        bookId: n.bookId,
        type,
        text: n.text.trim(),
        page,
        favorite: Boolean(n.favorite),
        createdAt: typeof n.createdAt === 'string' && n.createdAt ? n.createdAt : nowIso,
        updatedAt: typeof n.updatedAt === 'string' && n.updatedAt ? n.updatedAt : nowIso,
      });
    }
  }

  const covers: BookCover[] = [];
  if (Array.isArray(obj.covers)) {
    for (const item of obj.covers) {
      if (!item || typeof item !== 'object') continue;
      const c = item as Record<string, unknown>;
      if (
        typeof c.bookId !== 'string' ||
        !bookIds.has(c.bookId) ||
        typeof c.dataUrl !== 'string'
      ) {
        continue;
      }
      const blob = dataUrlToBlob(c.dataUrl);
      if (blob) {
        covers.push({ bookId: c.bookId, blob });
      }
    }
  }

  let yearlyGoal: YearlyGoal | undefined;
  if (obj.yearlyGoal && typeof obj.yearlyGoal === 'object') {
    const g = obj.yearlyGoal as Record<string, unknown>;
    if (
      typeof g.year === 'number' &&
      Number.isInteger(g.year) &&
      typeof g.target === 'number' &&
      Number.isInteger(g.target) &&
      g.target > 0
    ) {
      yearlyGoal = { year: g.year, target: g.target };
    }
  }

  let importedProfile: UserProfile | undefined;
  if (obj.profile && typeof obj.profile === 'object') {
    const p = obj.profile as Record<string, unknown>;
    if (typeof p.name === 'string' && p.name.trim()) {
      const purpose: UserPurpose = VALID_PURPOSES.includes(p.purpose as UserPurpose)
        ? (p.purpose as UserPurpose)
        : 'daily_log';
      importedProfile = {
        name: p.name.trim(),
        purpose,
        createdAt: isValidYmd(p.createdAt as string)
          ? (p.createdAt as string)
          : today(),
        onboarded: true,
      };
    }
  }

  let importedAvatar: UserAvatar | null | undefined;
  if (obj.avatar === null) {
    importedAvatar = null;
  } else if (obj.avatar && typeof obj.avatar === 'object') {
    const a = obj.avatar as Record<string, unknown>;
    if (typeof a.mime === 'string' && typeof a.data === 'string') {
      const blob = base64PartsToBlob(a.mime, a.data);
      if (blob) {
        importedAvatar = {
          blob,
          updatedAt:
            typeof a.updatedAt === 'string' && a.updatedAt
              ? a.updatedAt
              : nowIso,
        };
      }
    }
  }

  const readerStates: ReaderState[] = [];
  if (Array.isArray(obj.readerStates)) {
    for (const item of obj.readerStates) {
      if (!item || typeof item !== 'object') continue;
      const rs = item as Record<string, unknown>;
      if (
        typeof rs.bookId !== 'string' ||
        !bookIds.has(rs.bookId) ||
        typeof rs.page !== 'number' ||
        !Number.isFinite(rs.page) ||
        rs.page < 1
      ) {
        continue;
      }
      const rsTotal =
        typeof rs.totalPages === 'number' &&
        Number.isFinite(rs.totalPages) &&
        rs.totalPages > 0
          ? Math.round(rs.totalPages)
          : Math.round(rs.page);
      readerStates.push({
        bookId: rs.bookId,
        page: Math.round(rs.page),
        totalPages: rsTotal,
        updatedAt:
          typeof rs.updatedAt === 'string' && rs.updatedAt ? rs.updatedAt : nowIso,
      });
    }
  }

  return {
    books,
    covers,
    progressLogs,
    notes,
    readerStates,
    yearlyGoal,
    profile: importedProfile,
    avatar: importedAvatar,
  };
}

export function ProfileScreen({
  profile,
  onProfileUpdated,
  onResetAll,
}: ProfileScreenProps) {
  const containerRef = useRef<HTMLElement | null>(null);
  const currentYear = Number(today().slice(0, 4));
  const { avatarUrl } = useProfile();

  const [name, setName] = useState(profile.name);
  const [purpose, setPurpose] = useState<UserPurpose>(profile.purpose);
  const [goalInput, setGoalInput] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  const [storagePersisted, setStoragePersisted] = useState<boolean | null>(null);
  const [pdfStorage, setPdfStorage] = useState<{ count: number; totalBytes: number }>({
    count: 0,
    totalBytes: 0,
  });
  const [exportingJson, setExportingJson] = useState(false);
  const [exportingExcel, setExportingExcel] = useState(false);

  const [pendingImport, setPendingImport] = useState<BackupImportPayload | null>(
    null
  );
  const [importing, setImporting] = useState(false);

  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [resetPhrase, setResetPhrase] = useState('');
  const [resetting, setResetting] = useState(false);

  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [hasInstallPrompt, setHasInstallPrompt] = useState(
    () => getDeferredInstallPrompt() !== null
  );
  const standalone = isStandaloneMode();
  const isIos = isIosDevice();

  useEffect(() => {
    setName(profile.name);
    setPurpose(profile.purpose);
  }, [profile]);

  const loadSettingsState = useCallback(async () => {
    const [goal, storedPersist, pdfSummary] = await Promise.all([
      getYearlyGoal(),
      getSetting('storagePersisted'),
      getPdfStorageSummary(),
    ]);
    if (goal && goal.year === currentYear) {
      setGoalInput(goal.target > 0 ? String(goal.target) : '');
    }
    setPdfStorage(pdfSummary);
    let livePersist = storedPersist ?? false;
    if (navigator.storage && typeof navigator.storage.persisted === 'function') {
      try {
        livePersist = await navigator.storage.persisted();
      } catch {
        // Gunakan nilai yang tersimpan di IndexedDB
      }
    }
    setStoragePersisted(livePersist);
  }, [currentYear]);

  useEffect(() => {
    void loadSettingsState();
  }, [loadSettingsState]);

  useOnStoresChange(['settings', 'pdfs'], () => {
    void loadSettingsState();
  });

  useEffect(() => {
    return subscribeInstallPrompt(() => {
      setHasInstallPrompt(getDeferredInstallPrompt() !== null);
    });
  }, []);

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

  async function handleSaveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatusMsg(null);
    setErrorMsg(null);

    const trimmedName = name.trim();
    if (!trimmedName) {
      setErrorMsg('Nama panggilan wajib diisi.');
      return;
    }

    let targetGoal = 0;
    if (goalInput.trim()) {
      const parsed = Number(goalInput.trim());
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 9999) {
        setErrorMsg('Target tahunan harus berupa angka bulat 1 sampai 9999.');
        return;
      }
      targetGoal = parsed;
    }

    setSavingProfile(true);
    try {
      const updatedProfile: UserProfile = {
        ...profile,
        name: trimmedName,
        purpose,
      };
      await saveProfile(updatedProfile);
      await saveYearlyGoal({ year: currentYear, target: targetGoal });
      setStoredProfile(updatedProfile);
      onProfileUpdated(updatedProfile);
      setStatusMsg('Pengaturan profil dan target tahunan tersimpan.');
    } catch (err) {
      setErrorMsg(
        err instanceof DatabaseError ? err.userMessage : 'Gagal menyimpan pengaturan.'
      );
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleRequestPersist() {
    setErrorMsg(null);
    const granted = await requestPersistentStorage();
    await setSetting('storagePersisted', granted);
    setStoragePersisted(granted);
    setStatusMsg(
      granted
        ? 'Penyimpanan persisten aktif.'
        : 'Peramban belum mengaktifkan penyimpanan persisten otomatis. Lakukan cadangan berkala.'
    );
  }

  async function handleExportJson() {
    setExportingJson(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const [
        books,
        covers,
        progressLogs,
        notes,
        readerStates,
        yearlyGoal,
        avatarRecord,
      ] = await Promise.all([
        getAllBooks(),
        getAllCovers(),
        getAllProgressLogs(),
        getAllNotes(),
        getAllReaderStates(),
        getYearlyGoal(),
        getAvatar(),
      ]);

      const readerStateMap = new Map<string, ReaderState>();
      for (const rs of readerStates) {
        readerStateMap.set(rs.bookId, rs);
      }

      const exportedBooks = books.map((b) => ({
        ...b,
        hasPdf: Boolean(b.hasPdf),
        pdfFileName: b.pdfFileName ?? null,
        lastReadPage:
          readerStateMap.get(b.id)?.page ??
          (b.currentPage > 0 ? b.currentPage : null),
      }));

      const encodedCovers: Array<{ bookId: string; dataUrl: string }> = [];
      for (const c of covers) {
        const dataUrl = await blobToDataUrl(c.blob);
        if (dataUrl) encodedCovers.push({ bookId: c.bookId, dataUrl });
      }

      let encodedAvatar: { mime: string; data: string; updatedAt: string } | null =
        null;
      if (avatarRecord?.blob) {
        const parts = await blobToBase64Parts(avatarRecord.blob);
        encodedAvatar = {
          mime: parts.mime,
          data: parts.data,
          updatedAt: avatarRecord.updatedAt,
        };
      }

      const payload = {
        app: 'follion',
        version: APP_VERSION,
        exportedAt: new Date().toISOString(),
        profile,
        avatar: encodedAvatar,
        yearlyGoal: yearlyGoal ?? null,
        books: exportedBooks,
        covers: encodedCovers,
        progressLogs,
        notes,
        readerStates,
      };

      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: 'application/json',
      });
      downloadBlob(blob, `follion-backup-${today()}.json`);
      setStatusMsg('Cadangan JSON berhasil diunduh.');
    } catch (err) {
      setErrorMsg(
        err instanceof DatabaseError ? err.userMessage : 'Gagal mengekspor JSON.'
      );
    } finally {
      setExportingJson(false);
    }
  }

  function handleSelectJsonImport(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setErrorMsg(null);
    setStatusMsg(null);

    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result ?? ''));
        const validated = validateAndParseBackup(parsed);
        setPendingImport(validated);
      } catch (err) {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'Berkas JSON tidak dapat dibaca atau tidak valid.'
        );
      }
    };
    reader.onerror = () => setErrorMsg('Gagal membaca berkas dari perangkat.');
    reader.readAsText(file);
  }

  async function handleRunImport(mode: 'merge' | 'replace') {
    if (!pendingImport) return;
    setImporting(true);
    setErrorMsg(null);
    try {
      await importBackupAtomic(mode, pendingImport);
      const [nextProfile, nextAvatar] = await Promise.all([
        getProfile(),
        getAvatar(),
      ]);
      const resolvedProfile = nextProfile ?? profile;
      hydrateProfileStore(resolvedProfile, nextAvatar ?? null);
      if (mode === 'replace' && nextProfile) {
        onProfileUpdated(nextProfile);
      }
      if (pendingImport.yearlyGoal && pendingImport.yearlyGoal.year === currentYear) {
        setGoalInput(
          pendingImport.yearlyGoal.target > 0
            ? String(pendingImport.yearlyGoal.target)
            : ''
        );
      }
      const importedCount = pendingImport.books.length;
      setPendingImport(null);
      setStatusMsg(
        `Impor selesai (${importedCount} buku dengan mode ${
          mode === 'merge' ? 'gabung' : 'timpa'
        }).`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof DatabaseError ? err.userMessage : 'Gagal mengimpor cadangan.'
      );
    } finally {
      setImporting(false);
    }
  }

  async function handleExportExcel() {
    setExportingExcel(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const [books, progressLogs, notes, readerStates, XLSX] = await Promise.all([
        getAllBooks(),
        getAllProgressLogs(),
        getAllNotes(),
        getAllReaderStates(),
        import('xlsx'),
      ]);

      const titleMap = new Map<string, string>();
      for (const b of books) titleMap.set(b.id, b.title);

      const readerPageMap = new Map<string, number>();
      for (const rs of readerStates) readerPageMap.set(rs.bookId, rs.page);

      const bookRows = books.map((b) => ({
        ID: b.id,
        Judul: b.title,
        Penulis: b.author,
        Status: STATUS_LABELS[b.status],
        'Halaman Saat Ini': b.currentPage,
        'Total Halaman': b.totalPages ?? '',
        'Persen (%)': b.percent,
        'Ada PDF': b.hasPdf ? 'Ya' : 'Tidak',
        'Nama Berkas PDF': b.pdfFileName ?? '',
        'Halaman Terakhir':
          readerPageMap.get(b.id) ?? (b.currentPage > 0 ? b.currentPage : ''),
        Rating: b.rating ?? '',
        Genre: b.genre,
        Penerbit: b.publisher,
        Tahun: b.year ?? '',
        ISBN: b.isbn,
        'Tanggal Mulai': b.startedAt ?? '',
        'Tanggal Selesai': b.finishedAt ?? '',
        Sinopsis: b.synopsis,
      }));

      const logRows = progressLogs.map((l) => ({
        ID: l.id,
        'Judul Buku': titleMap.get(l.bookId) ?? l.bookId,
        Tanggal: l.date,
        Halaman: l.page ?? '',
        'Persen (%)': l.percent,
        'Halaman Dibaca': l.pagesRead,
        Koreksi: l.isCorrection ? 'Ya' : 'Tidak',
        Catatan: l.note,
      }));

      const noteRows = notes.map((n) => ({
        ID: n.id,
        'Judul Buku': titleMap.get(n.bookId) ?? n.bookId,
        Jenis: n.type === 'quote' ? 'Kutipan' : 'Catatan',
        Isi: n.text,
        Halaman: n.page ?? '',
        Favorit: n.favorite ? 'Ya' : 'Tidak',
        Tanggal: toLocalYmd(new Date(n.createdAt)),
      }));

      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.json_to_sheet(bookRows),
        'Buku'
      );
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.json_to_sheet(logRows),
        'Riwayat Progres'
      );
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.json_to_sheet(noteRows),
        'Catatan'
      );

      const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
      const blob = new Blob([out], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      downloadBlob(blob, `follion-data-${today()}.xlsx`);
      setStatusMsg('Berkas Excel berhasil dibuat.');
    } catch (err) {
      setErrorMsg(
        err instanceof DatabaseError
          ? err.userMessage
          : 'Gagal mengekspor data ke Excel.'
      );
    } finally {
      setExportingExcel(false);
    }
  }

  async function handleInstallApp() {
    const promptEvent = getDeferredInstallPrompt();
    if (!promptEvent) return;
    await promptEvent.prompt();
    await promptEvent.userChoice;
    clearDeferredInstallPrompt();
  }

  async function handleConfirmResetAll() {
    if (resetPhrase.trim().toUpperCase() !== RESET_CONFIRM_WORD) return;
    setResetting(true);
    setErrorMsg(null);
    try {
      await resetAllDataAtomic();
      clearAllBlobCache();
      resetProfileStore();
      try {
        localStorage.removeItem(FIRST_SPLASH_STORAGE_KEY);
      } catch {
        // Abaikan jika penyimpanan diblokir
      }
      setResetModalOpen(false);
      onResetAll();
    } catch (err) {
      setErrorMsg(
        err instanceof DatabaseError
          ? err.userMessage
          : 'Gagal menghapus seluruh data.'
      );
      setResetting(false);
    }
  }

  return (
    <section ref={containerRef} className="page-stack">
      <header>
        <h1 className="page-title">
          Profil & Cadangan
        </h1>
        <p className="text-xs text-[var(--ink-70)] m-0 mt-0.5">
          Kelola identitas lokal, target tahunan, serta ekspor dan cadangan data.
        </p>
      </header>

      {statusMsg ? (
        <p role="status" className="alert-banner m-0 font-semibold">
          {statusMsg}
        </p>
      ) : null}

      {errorMsg ? (
        <p role="alert" className="alert-banner-terracotta m-0 font-semibold">
          {errorMsg}
        </p>
      ) : null}

      <form onSubmit={handleSaveSettings} noValidate className="surface-card">
        <h2 className="section-title mb-3">
          Profil dan Target
        </h2>

        <div className="form-stack">
          <AvatarPicker
            name={name || profile.name}
            subtitle="Profil lokal di perangkat ini"
            avatarUrl={avatarUrl}
            size={56}
            busy={savingProfile}
            onSelectBlob={async (blob) => {
              const avatarRecord: UserAvatar = {
                blob,
                updatedAt: new Date().toISOString(),
              };
              updateAvatarInStore(avatarRecord);
              await saveAvatar(avatarRecord);
              setErrorMsg(null);
              setStatusMsg('Foto profil diperbarui.');
            }}
            onRemove={async () => {
              updateAvatarInStore(null);
              await deleteAvatar();
              setErrorMsg(null);
              setStatusMsg('Foto profil dihapus.');
            }}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field id="profile-name" label="Nama panggilan">
              <Input
                id="profile-name"
                type="text"
                maxLength={40}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Contoh: Diana"
              />
            </Field>

            <Field id="profile-purpose" label="Tujuan membaca">
              <Select
                id="profile-purpose"
                value={purpose}
                onChange={(e) => setPurpose(e.target.value as UserPurpose)}
              >
                {PURPOSE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <Field
            id="profile-goal"
            label={`Target buku tahun ${currentYear} (opsional)`}
            className="sm:max-w-xs"
          >
            <Input
              id="profile-goal"
              type="number"
              min={1}
              max={9999}
              inputMode="numeric"
              value={goalInput}
              onChange={(e) => setGoalInput(e.target.value)}
              placeholder="Contoh: 24"
              className="tabular-nums"
            />
          </Field>
        </div>

        <div className="form-actions">
          <Button type="submit" size="sm" disabled={savingProfile}>
            {savingProfile ? 'Menyimpan...' : 'Simpan Pengaturan'}
          </Button>
        </div>
      </form>

      <Card className="space-y-3">
        <h2 className="section-title">
          Ekspor dan Impor Data
        </h2>

        <DescriptionAction description="Simpan atau pulihkan seluruh data bacaan dalam format JSON atau Excel.">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void handleExportJson()}
            disabled={exportingJson}
          >
            <Download size={14} strokeWidth={2} aria-hidden="true" />
            <span>{exportingJson ? 'Memproses...' : 'Ekspor JSON'}</span>
          </Button>

          <label className="btn-secondary btn-sm cursor-pointer">
            <Upload size={14} strokeWidth={2} aria-hidden="true" />
            <span>Impor JSON</span>
            <input
              type="file"
              accept=".json,application/json"
              onChange={handleSelectJsonImport}
              className="sr-only"
            />
          </label>

          <Button
            variant="secondary"
            size="sm"
            onClick={() => void handleExportExcel()}
            disabled={exportingExcel}
          >
            <FileSpreadsheet size={14} strokeWidth={2} aria-hidden="true" />
            <span>
              {exportingExcel ? 'Memproses...' : 'Ekspor Excel (.xlsx)'}
            </span>
          </Button>
        </DescriptionAction>

        <p className="text-[11px] text-[var(--ink-70)] m-0 leading-relaxed">
          PDF tidak ikut diekspor, simpan berkas aslinya.
        </p>

        <div className="pt-3 border-t border-[var(--beige)] text-xs text-[var(--ink-70)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-[var(--ink)]">
              Status penyimpanan persisten:{' '}
              {storagePersisted === null
                ? 'Memeriksa...'
                : storagePersisted
                  ? 'Aktif'
                  : 'Belum aktif'}
            </span>
            {storagePersisted === false ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => void handleRequestPersist()}
              >
                Aktifkan
              </Button>
            ) : null}
          </div>
          <p className="text-[11px] font-semibold text-[var(--ink)] m-0 mt-1.5 tabular-nums">
            Ukuran PDF tersimpan:{' '}
            {pdfStorage.count > 0
              ? `${formatPdfSizeId(pdfStorage.totalBytes)} (${pdfStorage.count} berkas)`
              : '0 B'}
          </p>
          <p className="m-0 mt-2 leading-relaxed">
            Seluruh data disimpan secara lokal di IndexedDB perangkat ini tanpa server. Lakukan ekspor cadangan JSON secara berkala agar data tetap aman jika penyimpanan peramban dibersihkan (terutama pada Safari iOS jika aplikasi jarang dibuka).
          </p>
        </div>
      </Card>

      {!standalone ? (
        <Card className="space-y-2.5">
          <div className="flex items-center gap-2">
            <Smartphone size={16} strokeWidth={2} aria-hidden="true" />
            <h2 className="section-title">
              Pasang Aplikasi
            </h2>
          </div>

          {hasInstallPrompt ? (
            <DescriptionAction
              description="Pasang Follion di perangkat agar terbuka langsung dari layar utama dan tetap berjalan offline."
              longText
            >
              <Button size="sm" onClick={() => void handleInstallApp()}>
                Pasang Follion
              </Button>
            </DescriptionAction>
          ) : isIos ? (
            <p className="text-[13px] text-[var(--ink-70)] m-0 leading-relaxed">
              Untuk memasang di iPhone atau iPad: ketuk tombol <strong>Bagikan</strong> pada bilah Safari, lalu pilih <strong>Tambah ke Layar Utama</strong>.
            </p>
          ) : (
            <p className="text-[13px] text-[var(--ink-70)] m-0 leading-relaxed">
              Buka menu peramban lalu pilih opsi pasang atau tambahkan ke layar utama bila tersedia.
            </p>
          )}
        </Card>
      ) : null}

      <Card borderTone="terracotta" className="space-y-2">
        <h2 className="section-title">
          Reset Data
        </h2>
        <DescriptionAction
          description="Menghapus seluruh buku, sampul, riwayat progres, catatan, dan pengaturan profil dari perangkat ini."
          longText
        >
          <Button
            variant="danger"
            size="sm"
            onClick={() => {
              setResetPhrase('');
              setResetModalOpen(true);
            }}
          >
            <Trash2 size={14} strokeWidth={2} aria-hidden="true" />
            <span>Reset Semua Data</span>
          </Button>
        </DescriptionAction>
      </Card>

      <footer className="text-xs text-[var(--ink-70)] tabular-nums">
        Follion versi {APP_VERSION}
      </footer>

      <Modal
        open={Boolean(pendingImport)}
        title="Pilih Mode Impor JSON"
        onClose={() => {
          if (!importing) setPendingImport(null);
        }}
        maxWidthClass="max-w-[420px]"
      >
        {pendingImport ? (
          <div>
            <p className="text-[13px] text-[var(--ink-70)] m-0 leading-relaxed">
              Ditemukan <strong>{pendingImport.books.length}</strong> buku,{' '}
              <strong>{pendingImport.progressLogs.length}</strong> log progres, dan{' '}
              <strong>{pendingImport.notes.length}</strong> catatan di dalam berkas.
            </p>
            <ModalFooter stack>
              <Button
                fullWidth
                disabled={importing}
                onClick={() => void handleRunImport('merge')}
              >
                {importing ? 'Memproses...' : 'Gabungkan dengan data saat ini'}
              </Button>
              <Button
                variant="danger"
                fullWidth
                disabled={importing}
                onClick={() => void handleRunImport('replace')}
              >
                {importing ? 'Memproses...' : 'Timpa seluruh data saat ini'}
              </Button>
              <Button
                variant="secondary"
                fullWidth
                disabled={importing}
                onClick={() => setPendingImport(null)}
              >
                Batal
              </Button>
            </ModalFooter>
          </div>
        ) : null}
      </Modal>

      <Modal
        open={resetModalOpen}
        title="Konfirmasi Reset Data"
        onClose={() => {
          if (!resetting) setResetModalOpen(false);
        }}
        maxWidthClass="max-w-sm"
      >
        <div className="space-y-3">
          <p className="text-[13px] text-[var(--ink-70)] m-0 leading-relaxed">
            Semua data lokal akan dihapus permanen. Ketik <strong>{RESET_CONFIRM_WORD}</strong> di bawah untuk melanjutkan.
          </p>
          <div>
            <label htmlFor="reset-confirm-input" className="sr-only">
              Ketik {RESET_CONFIRM_WORD} untuk konfirmasi
            </label>
            <Input
              id="reset-confirm-input"
              type="text"
              autoFocus
              value={resetPhrase}
              onChange={(e) => setResetPhrase(e.target.value)}
              placeholder={`Ketik ${RESET_CONFIRM_WORD}`}
            />
          </div>
        </div>
        <ModalFooter>
          <Button
            variant="secondary"
            disabled={resetting}
            onClick={() => setResetModalOpen(false)}
          >
            Batal
          </Button>
          <Button
            variant="danger"
            disabled={
              resetting ||
              resetPhrase.trim().toUpperCase() !== RESET_CONFIRM_WORD
            }
            onClick={() => void handleConfirmResetAll()}
          >
            {resetting ? 'Menghapus...' : 'Hapus Permanen'}
          </Button>
        </ModalFooter>
      </Modal>
    </section>
  );
}
