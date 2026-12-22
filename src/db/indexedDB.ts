import type {
  Book,
  BookCover,
  BookNote,
  BookPdf,
  BookPdfMeta,
  BookStatus,
  ProgressLog,
  ReaderState,
  SettingKey,
  SettingRecord,
  SettingsMap,
  UserAvatar,
  UserProfile,
  YearlyGoal,
} from '../types';
import { recomputeLogSeries } from '../utils/bookHelpers';
import { isValidYmd, today } from '../utils/dateHelpers';
import { dataUrlToBlob } from '../utils/imageHelpers';
import { emitStoreChanges, type DbStoreName } from './dbEvents';

const DB_NAME = 'bookqu-db';
const DB_VERSION = 2;

export const STORES = {
  books: 'books',
  covers: 'covers',
  pdfs: 'pdfs',
  readerState: 'readerState',
  progressLogs: 'progressLogs',
  notes: 'notes',
  settings: 'settings',
} as const;

export class DatabaseError extends Error {
  readonly userMessage: string;
  readonly causeError?: unknown;

  constructor(userMessage: string, causeError?: unknown) {
    super(userMessage);
    this.name = 'DatabaseError';
    this.userMessage = userMessage;
    this.causeError = causeError;
  }
}

function mapIndexedDbError(err: unknown, context: string): DatabaseError {
  if (err instanceof DatabaseError) return err;
  const domErr = err as { name?: string; message?: string } | null;
  if (domErr?.name === 'QuotaExceededError') {
    return new DatabaseError(
      'Penyimpanan perangkat penuh. Hapus sebagian gambar sampul atau berkas PDF, atau ekspor cadangan data.',
      err
    );
  }
  if (domErr?.name === 'SecurityError' || domErr?.name === 'InvalidStateError') {
    return new DatabaseError(
      'Penyimpanan lokal diblokir oleh peramban. Pastikan mode privat tidak membatasi IndexedDB.',
      err
    );
  }
  return new DatabaseError(
    `Terjadi gangguan saat ${context}. Coba muat ulang halaman.`,
    err
  );
}

let dbPromise: Promise<IDBDatabase> | null = null;

export function openDatabase(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  if (typeof indexedDB === 'undefined') {
    return Promise.reject(
      new DatabaseError('Peramban ini tidak mendukung penyimpanan IndexedDB.')
    );
  }

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = request.result;
      const oldVersion = event.oldVersion;

      if (oldVersion < 1) {
        if (!db.objectStoreNames.contains(STORES.books)) {
          const bookStore = db.createObjectStore(STORES.books, { keyPath: 'id' });
          bookStore.createIndex('status', 'status', { unique: false });
          bookStore.createIndex('updatedAt', 'updatedAt', { unique: false });
        }

        if (!db.objectStoreNames.contains(STORES.covers)) {
          db.createObjectStore(STORES.covers, { keyPath: 'bookId' });
        }

        if (!db.objectStoreNames.contains(STORES.progressLogs)) {
          const logStore = db.createObjectStore(STORES.progressLogs, { keyPath: 'id' });
          logStore.createIndex('bookId', 'bookId', { unique: false });
          logStore.createIndex('date', 'date', { unique: false });
        }

        if (!db.objectStoreNames.contains(STORES.notes)) {
          const noteStore = db.createObjectStore(STORES.notes, { keyPath: 'id' });
          noteStore.createIndex('bookId', 'bookId', { unique: false });
          noteStore.createIndex('createdAt', 'createdAt', { unique: false });
        }

        if (!db.objectStoreNames.contains(STORES.settings)) {
          db.createObjectStore(STORES.settings, { keyPath: 'key' });
        }
      }

      if (oldVersion < 2) {
        if (!db.objectStoreNames.contains(STORES.pdfs)) {
          db.createObjectStore(STORES.pdfs, { keyPath: 'bookId' });
        }
        if (!db.objectStoreNames.contains(STORES.readerState)) {
          db.createObjectStore(STORES.readerState, { keyPath: 'bookId' });
        }
      }
    };

    request.onblocked = () => {
      reject(
        new DatabaseError(
          'Database sedang digunakan tab lain. Tutup tab Follion lainnya lalu muat ulang.'
        )
      );
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      db.onclose = () => {
        dbPromise = null;
      };
      resolve(db);
    };

    request.onerror = () => {
      dbPromise = null;
      reject(mapIndexedDbError(request.error, 'membuka database lokal'));
    };
  });

  return dbPromise;
}

function reqToPromise<T>(request: IDBRequest<T>, context: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(mapIndexedDbError(request.error, context));
  });
}

function txDone(tx: IDBTransaction, context: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () =>
      reject(mapIndexedDbError(tx.error ?? new Error('Transaksi dibatalkan'), context));
    tx.onerror = () => reject(mapIndexedDbError(tx.error, context));
  });
}

// ---- Books ----

export async function getAllBooks(): Promise<Book[]> {
  const db = await openDatabase();
  const tx = db.transaction(STORES.books, 'readonly');
  const store = tx.objectStore(STORES.books);
  const items = await reqToPromise<Book[]>(store.getAll(), 'membaca daftar buku');
  return items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function getBookById(id: string): Promise<Book | undefined> {
  const db = await openDatabase();
  const tx = db.transaction(STORES.books, 'readonly');
  return reqToPromise<Book | undefined>(
    tx.objectStore(STORES.books).get(id),
    'membaca detail buku'
  );
}

export async function getBooksByStatus(status: BookStatus): Promise<Book[]> {
  const db = await openDatabase();
  const tx = db.transaction(STORES.books, 'readonly');
  const index = tx.objectStore(STORES.books).index('status');
  return reqToPromise<Book[]>(index.getAll(status), 'memfilter buku berdasarkan status');
}

export async function putBook(book: Book): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(STORES.books, 'readwrite');
  tx.objectStore(STORES.books).put(book);
  await txDone(tx, 'menyimpan buku');
  emitStoreChanges(['books']);
}

export type CoverWriteAction =
  | { type: 'keep' }
  | { type: 'put'; blob: Blob }
  | { type: 'delete' };

export type PdfWriteAction =
  | { type: 'keep' }
  | { type: 'put'; pdf: Omit<BookPdf, 'bookId'> }
  | { type: 'delete' };

interface StoredImageRecord {
  buffer?: ArrayBuffer;
  mimeType?: string;
  byteLength?: number;
  blob?: Blob;
}

interface StoredCoverRecord extends StoredImageRecord {
  bookId: string;
}

interface StoredAvatarRecord extends StoredImageRecord {
  updatedAt: string;
}

async function prepareStoredImage(
  blob: Blob,
  context: string
): Promise<{ buffer: ArrayBuffer; mimeType: string; byteLength: number }> {
  if (!blob || blob.size <= 0) {
    throw new DatabaseError(`Data gambar untuk ${context} kosong.`);
  }
  const buffer = await blob.arrayBuffer();
  if (buffer.byteLength <= 0 || buffer.byteLength !== blob.size) {
    throw new DatabaseError(`Data gambar untuk ${context} tidak utuh.`);
  }
  return {
    buffer,
    mimeType: blob.type || 'image/jpeg',
    byteLength: buffer.byteLength,
  };
}

function extractStoredBlob(record: StoredImageRecord | undefined | null): Blob | null {
  if (!record) return null;
  if (record.buffer instanceof ArrayBuffer) {
    if (record.buffer.byteLength <= 0) return null;
    if (
      typeof record.byteLength === 'number' &&
      record.buffer.byteLength !== record.byteLength
    ) {
      return null;
    }
    return new Blob([record.buffer], {
      type: record.mimeType || 'image/jpeg',
    });
  }
  if (record.buffer && ArrayBuffer.isView(record.buffer)) {
    const view = record.buffer as ArrayBufferView;
    if (view.byteLength <= 0) return null;
    const copy = new Uint8Array(view.byteLength);
    copy.set(new Uint8Array(view.buffer, view.byteOffset, view.byteLength));
    return new Blob([copy], { type: record.mimeType || 'image/jpeg' });
  }
  if (record.blob instanceof Blob) {
    return record.blob.size > 0 ? record.blob : null;
  }
  return null;
}

/**
 * Menyimpan buku, perubahan sampul, perubahan PDF, dan (opsional) pembaruan log progres
 * dalam satu transaksi atomik readwrite.
 */
export async function saveBookWithCoverAtomic(
  book: Book,
  coverAction: CoverWriteAction,
  updatedLogs?: readonly ProgressLog[],
  pdfAction: PdfWriteAction = { type: 'keep' }
): Promise<void> {
  const preparedCover =
    coverAction.type === 'put'
      ? await prepareStoredImage(coverAction.blob, 'sampul buku')
      : null;

  const db = await openDatabase();
  const storeNames: string[] = [STORES.books];
  if (coverAction.type !== 'keep') storeNames.push(STORES.covers);
  if (pdfAction.type !== 'keep') {
    storeNames.push(STORES.pdfs, STORES.readerState);
  }
  if (updatedLogs !== undefined) storeNames.push(STORES.progressLogs);

  const tx = db.transaction(storeNames, 'readwrite');
  tx.objectStore(STORES.books).put(book);

  if (preparedCover) {
    tx.objectStore(STORES.covers).put({
      bookId: book.id,
      ...preparedCover,
    } satisfies StoredCoverRecord);
  } else if (coverAction.type === 'delete') {
    tx.objectStore(STORES.covers).delete(book.id);
  }

  if (pdfAction.type === 'put') {
    tx.objectStore(STORES.pdfs).put({
      bookId: book.id,
      ...pdfAction.pdf,
    } satisfies BookPdf);
    tx.objectStore(STORES.readerState).delete(book.id);
  } else if (pdfAction.type === 'delete') {
    tx.objectStore(STORES.pdfs).delete(book.id);
    tx.objectStore(STORES.readerState).delete(book.id);
  }

  if (updatedLogs !== undefined) {
    const logStore = tx.objectStore(STORES.progressLogs);
    const existingKeys = await reqToPromise<IDBValidKey[]>(
      logStore.index('bookId').getAllKeys(book.id),
      'memperbarui log progres buku'
    );
    for (const key of existingKeys) {
      logStore.delete(key);
    }
    for (const log of updatedLogs) {
      logStore.put(log);
    }
  }

  await txDone(tx, 'menyimpan data buku');

  if (preparedCover) {
    const verified = await getCover(book.id);
    if (!verified || verified.size !== preparedCover.byteLength) {
      try {
        const cleanupTx = db.transaction(STORES.covers, 'readwrite');
        cleanupTx.objectStore(STORES.covers).delete(book.id);
        await txDone(cleanupTx, 'membersihkan sampul tidak valid');
      } catch {
        // Abaikan jika pembersihan gagal
      }
      throw new DatabaseError(
        'Verifikasi penyimpanan sampul gagal: ukuran berkas tidak cocok. Coba lagi.'
      );
    }
  }

  const changed: DbStoreName[] = ['books'];
  if (coverAction.type !== 'keep') changed.push('covers');
  if (pdfAction.type !== 'keep') changed.push('pdfs', 'readerState');
  if (updatedLogs !== undefined) changed.push('progressLogs');
  emitStoreChanges(changed);
}

/**
 * Menghapus buku beserta sampul, berkas PDF, status pembaca, seluruh log progres,
 * dan catatannya secara atomik dalam satu transaksi readwrite.
 */
export async function deleteBookAtomic(bookId: string): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(
    [
      STORES.books,
      STORES.covers,
      STORES.pdfs,
      STORES.readerState,
      STORES.progressLogs,
      STORES.notes,
    ],
    'readwrite'
  );

  tx.objectStore(STORES.books).delete(bookId);
  tx.objectStore(STORES.covers).delete(bookId);
  tx.objectStore(STORES.pdfs).delete(bookId);
  tx.objectStore(STORES.readerState).delete(bookId);

  const logIndex = tx.objectStore(STORES.progressLogs).index('bookId');
  const logKeys = await reqToPromise<IDBValidKey[]>(
    logIndex.getAllKeys(bookId),
    'mengambil kunci log buku'
  );
  const logStore = tx.objectStore(STORES.progressLogs);
  for (const key of logKeys) {
    logStore.delete(key);
  }

  const noteIndex = tx.objectStore(STORES.notes).index('bookId');
  const noteKeys = await reqToPromise<IDBValidKey[]>(
    noteIndex.getAllKeys(bookId),
    'mengambil kunci catatan buku'
  );
  const noteStore = tx.objectStore(STORES.notes);
  for (const key of noteKeys) {
    noteStore.delete(key);
  }

  await txDone(tx, 'menghapus buku beserta data terkait');
  emitStoreChanges([
    'books',
    'covers',
    'pdfs',
    'readerState',
    'progressLogs',
    'notes',
  ]);
}

// ---- Covers ----

export async function getCover(bookId: string): Promise<Blob | null> {
  const db = await openDatabase();
  const tx = db.transaction(STORES.covers, 'readonly');
  const record = await reqToPromise<StoredCoverRecord | undefined>(
    tx.objectStore(STORES.covers).get(bookId),
    'membaca sampul buku'
  );
  return extractStoredBlob(record);
}

export async function putCover(bookId: string, blob: Blob): Promise<void> {
  const prepared = await prepareStoredImage(blob, 'sampul buku');
  const db = await openDatabase();
  const tx = db.transaction(STORES.covers, 'readwrite');
  tx.objectStore(STORES.covers).put({
    bookId,
    ...prepared,
  } satisfies StoredCoverRecord);
  await txDone(tx, 'menyimpan sampul buku');

  const verified = await getCover(bookId);
  if (!verified || verified.size !== prepared.byteLength) {
    throw new DatabaseError(
      'Verifikasi penyimpanan sampul gagal: ukuran berkas tidak cocok.'
    );
  }
  emitStoreChanges(['covers']);
}

export async function deleteCover(bookId: string): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(STORES.covers, 'readwrite');
  tx.objectStore(STORES.covers).delete(bookId);
  await txDone(tx, 'menghapus sampul buku');
  emitStoreChanges(['covers']);
}

// ---- PDFs & Reader State ----

export async function getPdf(bookId: string): Promise<BookPdf | null> {
  const db = await openDatabase();
  const tx = db.transaction(STORES.pdfs, 'readonly');
  const record = await reqToPromise<BookPdf | undefined>(
    tx.objectStore(STORES.pdfs).get(bookId),
    'membaca berkas PDF buku'
  );
  return record ?? null;
}

export async function getPdfMeta(bookId: string): Promise<BookPdfMeta | null> {
  const db = await openDatabase();
  const tx = db.transaction(STORES.pdfs, 'readonly');
  const record = await reqToPromise<BookPdf | undefined>(
    tx.objectStore(STORES.pdfs).get(bookId),
    'membaca metadata PDF buku'
  );
  if (!record) return null;
  return {
    bookId: record.bookId,
    fileName: record.fileName,
    sizeBytes: record.sizeBytes,
    totalPages: record.totalPages,
    updatedAt: record.updatedAt,
  };
}

export async function getPdfStorageSummary(): Promise<{
  count: number;
  totalBytes: number;
}> {
  const db = await openDatabase();
  const tx = db.transaction(STORES.pdfs, 'readonly');
  const store = tx.objectStore(STORES.pdfs);
  return new Promise((resolve, reject) => {
    let count = 0;
    let totalBytes = 0;
    const req = store.openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) {
        resolve({ count, totalBytes });
        return;
      }
      const val = cursor.value as BookPdf | undefined;
      if (val) {
        count += 1;
        totalBytes += Number.isFinite(val.sizeBytes) ? val.sizeBytes : 0;
      }
      cursor.continue();
    };
    req.onerror = () =>
      reject(mapIndexedDbError(req.error, 'menghitung ukuran PDF tersimpan'));
  });
}

export async function deletePdfAtomic(book: Book): Promise<Book> {
  const nowIso = new Date().toISOString();
  const updatedBook: Book = {
    ...book,
    hasPdf: false,
    pdfFileName: null,
    pdfSizeBytes: null,
    updatedAt: nowIso,
  };

  const db = await openDatabase();
  const tx = db.transaction(
    [STORES.books, STORES.pdfs, STORES.readerState],
    'readwrite'
  );
  tx.objectStore(STORES.books).put(updatedBook);
  tx.objectStore(STORES.pdfs).delete(book.id);
  tx.objectStore(STORES.readerState).delete(book.id);
  await txDone(tx, 'menghapus lampiran PDF');
  emitStoreChanges(['books', 'pdfs', 'readerState']);
  return updatedBook;
}

export async function getReaderState(bookId: string): Promise<ReaderState | null> {
  const db = await openDatabase();
  const tx = db.transaction(STORES.readerState, 'readonly');
  const record = await reqToPromise<ReaderState | undefined>(
    tx.objectStore(STORES.readerState).get(bookId),
    'membaca status halaman terakhir'
  );
  return record ?? null;
}

export async function getAllReaderStates(): Promise<ReaderState[]> {
  const db = await openDatabase();
  const tx = db.transaction(STORES.readerState, 'readonly');
  return reqToPromise<ReaderState[]>(
    tx.objectStore(STORES.readerState).getAll(),
    'membaca seluruh status halaman terakhir'
  );
}

export async function putReaderState(state: ReaderState): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(STORES.readerState, 'readwrite');
  tx.objectStore(STORES.readerState).put(state);
  await txDone(tx, 'menyimpan halaman terakhir pembaca');
  emitStoreChanges(['readerState']);
}

export async function saveReaderProgressAtomic(
  book: Book,
  logs: readonly ProgressLog[],
  readerState: ReaderState
): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(
    [STORES.books, STORES.progressLogs, STORES.readerState],
    'readwrite'
  );

  tx.objectStore(STORES.books).put(book);

  const logStore = tx.objectStore(STORES.progressLogs);
  const existingKeys = await reqToPromise<IDBValidKey[]>(
    logStore.index('bookId').getAllKeys(book.id),
    'memperbarui log progres sesi baca'
  );
  for (const key of existingKeys) {
    logStore.delete(key);
  }
  for (const log of logs) {
    logStore.put(log);
  }

  tx.objectStore(STORES.readerState).put(readerState);

  await txDone(tx, 'menyinkronkan progres sesi baca');
  emitStoreChanges(['books', 'progressLogs', 'readerState']);
}

// ---- Progress Logs ----

export async function getAllProgressLogs(): Promise<ProgressLog[]> {
  const db = await openDatabase();
  const tx = db.transaction(STORES.progressLogs, 'readonly');
  return reqToPromise<ProgressLog[]>(
    tx.objectStore(STORES.progressLogs).getAll(),
    'membaca seluruh log progres'
  );
}

export async function getProgressLogsByBook(bookId: string): Promise<ProgressLog[]> {
  const db = await openDatabase();
  const tx = db.transaction(STORES.progressLogs, 'readonly');
  const index = tx.objectStore(STORES.progressLogs).index('bookId');
  const logs = await reqToPromise<ProgressLog[]>(
    index.getAll(bookId),
    'membaca log progres buku'
  );
  return logs.sort((a, b) => {
    const byDate = a.date.localeCompare(b.date);
    if (byDate !== 0) return byDate;
    return a.createdAt.localeCompare(b.createdAt);
  });
}

export async function getProgressLogsByDate(date: string): Promise<ProgressLog[]> {
  const db = await openDatabase();
  const tx = db.transaction(STORES.progressLogs, 'readonly');
  const index = tx.objectStore(STORES.progressLogs).index('date');
  return reqToPromise<ProgressLog[]>(
    index.getAll(date),
    'membaca log progres harian'
  );
}

/**
 * Menyimpan perubahan buku dan mengganti seluruh log milik buku tersebut secara atomik
 * (berguna saat tambah, edit, hapus log, atau perubahan totalPages).
 */
export async function saveBookAndLogsAtomic(
  book: Book,
  logs: readonly ProgressLog[]
): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction([STORES.books, STORES.progressLogs], 'readwrite');

  tx.objectStore(STORES.books).put(book);

  const logStore = tx.objectStore(STORES.progressLogs);
  const existingKeys = await reqToPromise<IDBValidKey[]>(
    logStore.index('bookId').getAllKeys(book.id),
    'memperbarui log progres buku'
  );
  for (const key of existingKeys) {
    logStore.delete(key);
  }
  for (const log of logs) {
    logStore.put(log);
  }

  await txDone(tx, 'menyimpan progres bacaan');
  emitStoreChanges(['books', 'progressLogs']);
}

// ---- Notes & Quotes ----

export async function getAllNotes(): Promise<BookNote[]> {
  const db = await openDatabase();
  const tx = db.transaction(STORES.notes, 'readonly');
  const items = await reqToPromise<BookNote[]>(
    tx.objectStore(STORES.notes).getAll(),
    'membaca daftar catatan'
  );
  return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function getNotesByBook(bookId: string): Promise<BookNote[]> {
  const db = await openDatabase();
  const tx = db.transaction(STORES.notes, 'readonly');
  const index = tx.objectStore(STORES.notes).index('bookId');
  const items = await reqToPromise<BookNote[]>(
    index.getAll(bookId),
    'membaca catatan buku'
  );
  return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function putNote(note: BookNote): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(STORES.notes, 'readwrite');
  tx.objectStore(STORES.notes).put(note);
  await txDone(tx, 'menyimpan catatan');
  emitStoreChanges(['notes']);
}

export async function deleteNote(noteId: string): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(STORES.notes, 'readwrite');
  tx.objectStore(STORES.notes).delete(noteId);
  await txDone(tx, 'menghapus catatan');
  emitStoreChanges(['notes']);
}

// ---- Settings ----

export async function getSetting<K extends SettingKey>(
  key: K
): Promise<SettingsMap[K] | undefined> {
  const db = await openDatabase();
  const tx = db.transaction(STORES.settings, 'readonly');
  const record = await reqToPromise<SettingRecord<K> | undefined>(
    tx.objectStore(STORES.settings).get(key),
    'membaca pengaturan'
  );
  return record?.value;
}

export async function setSetting<K extends SettingKey>(
  key: K,
  value: SettingsMap[K]
): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(STORES.settings, 'readwrite');
  tx.objectStore(STORES.settings).put({ key, value } satisfies SettingRecord<K>);
  await txDone(tx, 'menyimpan pengaturan');
  emitStoreChanges(['settings']);
}

export async function getProfile(): Promise<UserProfile | undefined> {
  return getSetting('profile');
}

export async function saveProfile(profile: UserProfile): Promise<void> {
  return setSetting('profile', profile);
}

export async function getAvatar(): Promise<UserAvatar | undefined> {
  const db = await openDatabase();
  const tx = db.transaction(STORES.settings, 'readonly');
  const record = await reqToPromise<SettingRecord<'avatar'> | undefined>(
    tx.objectStore(STORES.settings).get('avatar'),
    'membaca foto profil'
  );
  const raw = record?.value as StoredAvatarRecord | undefined;
  if (!raw) return undefined;
  const blob = extractStoredBlob(raw);
  if (!blob) return undefined;
  return {
    blob,
    updatedAt: raw.updatedAt,
  };
}

export async function saveAvatar(avatar: UserAvatar): Promise<void> {
  const prepared = await prepareStoredImage(avatar.blob, 'foto profil');
  const db = await openDatabase();
  const tx = db.transaction(STORES.settings, 'readwrite');
  const stored: StoredAvatarRecord = {
    ...prepared,
    updatedAt: avatar.updatedAt,
  };
  tx.objectStore(STORES.settings).put({
    key: 'avatar',
    value: stored as unknown as UserAvatar,
  } satisfies SettingRecord<'avatar'>);
  await txDone(tx, 'menyimpan foto profil');

  const verified = await getAvatar();
  if (!verified || verified.blob.size !== prepared.byteLength) {
    try {
      const cleanupTx = db.transaction(STORES.settings, 'readwrite');
      cleanupTx.objectStore(STORES.settings).delete('avatar');
      await txDone(cleanupTx, 'membersihkan foto profil tidak valid');
    } catch {
      // Abaikan jika pembersihan gagal
    }
    throw new DatabaseError(
      'Verifikasi penyimpanan foto profil gagal: ukuran berkas tidak cocok. Coba lagi.'
    );
  }
  emitStoreChanges(['settings']);
}

export async function deleteAvatar(): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(STORES.settings, 'readwrite');
  tx.objectStore(STORES.settings).delete('avatar');
  await txDone(tx, 'menghapus foto profil');
  emitStoreChanges(['settings']);
}

export async function getYearlyGoal(): Promise<YearlyGoal | undefined> {
  return getSetting('yearlyGoal');
}

export async function saveYearlyGoal(goal: YearlyGoal): Promise<void> {
  return setSetting('yearlyGoal', goal);
}

export async function getAllCovers(): Promise<BookCover[]> {
  const db = await openDatabase();
  const tx = db.transaction(STORES.covers, 'readonly');
  const records = await reqToPromise<StoredCoverRecord[]>(
    tx.objectStore(STORES.covers).getAll(),
    'membaca seluruh sampul buku'
  );
  const normalized: BookCover[] = [];
  for (const record of records) {
    const blob = extractStoredBlob(record);
    if (blob) {
      normalized.push({ bookId: record.bookId, blob });
    }
  }
  return normalized;
}

export interface DashboardRawData {
  books: Book[];
  progressLogs: ProgressLog[];
  notes: BookNote[];
  yearlyGoal: YearlyGoal | null;
}

/**
 * Membaca seluruh data dashboard (books, progressLogs, notes, yearlyGoal)
 * dalam satu transaksi readonly tanpa kueri per buku.
 */
export async function getDashboardData(): Promise<DashboardRawData> {
  const db = await openDatabase();
  const tx = db.transaction(
    [STORES.books, STORES.progressLogs, STORES.notes, STORES.settings],
    'readonly'
  );
  const [books, progressLogs, notes, goalRecord] = await Promise.all([
    reqToPromise<Book[]>(
      tx.objectStore(STORES.books).getAll(),
      'membaca daftar buku dashboard'
    ),
    reqToPromise<ProgressLog[]>(
      tx.objectStore(STORES.progressLogs).getAll(),
      'membaca log progres dashboard'
    ),
    reqToPromise<BookNote[]>(
      tx.objectStore(STORES.notes).getAll(),
      'membaca catatan dashboard'
    ),
    reqToPromise<SettingRecord<'yearlyGoal'> | undefined>(
      tx.objectStore(STORES.settings).get('yearlyGoal'),
      'membaca target tahunan dashboard'
    ),
  ]);

  return {
    books: books.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    progressLogs,
    notes: notes.sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    yearlyGoal: goalRecord?.value ?? null,
  };
}

export interface BackupImportPayload {
  books: Book[];
  covers: BookCover[];
  progressLogs: ProgressLog[];
  notes: BookNote[];
  readerStates?: ReaderState[];
  yearlyGoal?: YearlyGoal;
  profile?: UserProfile;
  avatar?: UserAvatar | null;
}

/**
 * Mengimpor data cadangan secara atomik (gabungkan atau timpa data lama).
 */
export async function importBackupAtomic(
  mode: 'merge' | 'replace',
  payload: BackupImportPayload
): Promise<void> {
  const preparedCovers = await Promise.all(
    payload.covers.map(async (cover) => ({
      bookId: cover.bookId,
      ...(await prepareStoredImage(cover.blob, 'impor sampul buku')),
    }))
  );
  const coverBookIds = new Set(preparedCovers.map((c) => c.bookId));

  const preparedAvatar = payload.avatar
    ? {
        ...(await prepareStoredImage(payload.avatar.blob, 'impor foto profil')),
        updatedAt: payload.avatar.updatedAt,
      }
    : null;

  const db = await openDatabase();
  const tx = db.transaction(
    [
      STORES.books,
      STORES.covers,
      STORES.pdfs,
      STORES.readerState,
      STORES.progressLogs,
      STORES.notes,
      STORES.settings,
    ],
    'readwrite'
  );

  const bookStore = tx.objectStore(STORES.books);
  const coverStore = tx.objectStore(STORES.covers);
  const pdfStore = tx.objectStore(STORES.pdfs);
  const readerStateStore = tx.objectStore(STORES.readerState);
  const logStore = tx.objectStore(STORES.progressLogs);
  const noteStore = tx.objectStore(STORES.notes);
  const settingStore = tx.objectStore(STORES.settings);

  if (mode === 'replace') {
    bookStore.clear();
    coverStore.clear();
    pdfStore.clear();
    readerStateStore.clear();
    logStore.clear();
    noteStore.clear();
  }

  for (const book of payload.books) {
    const nextBook = coverBookIds.has(book.id)
      ? { ...book, imageVersion: (book.imageVersion ?? 0) + 1 }
      : book;
    bookStore.put(nextBook);
  }
  for (const cover of preparedCovers) {
    coverStore.put(cover satisfies StoredCoverRecord);
  }
  for (const log of payload.progressLogs) {
    logStore.put(log);
  }
  for (const note of payload.notes) {
    noteStore.put(note);
  }
  if (payload.readerStates) {
    for (const rs of payload.readerStates) {
      readerStateStore.put(rs);
    }
  }

  if (payload.yearlyGoal) {
    settingStore.put({
      key: 'yearlyGoal',
      value: payload.yearlyGoal,
    } satisfies SettingRecord<'yearlyGoal'>);
  }
  if (mode === 'replace' && payload.profile) {
    settingStore.put({
      key: 'profile',
      value: payload.profile,
    } satisfies SettingRecord<'profile'>);
  }

  if (mode === 'replace') {
    if (preparedAvatar) {
      settingStore.put({
        key: 'avatar',
        value: preparedAvatar as unknown as UserAvatar,
      } satisfies SettingRecord<'avatar'>);
    } else {
      settingStore.delete('avatar');
    }
  } else if (preparedAvatar) {
    const existingAvatar = await reqToPromise<SettingRecord<'avatar'> | undefined>(
      settingStore.get('avatar'),
      'memeriksa foto profil'
    );
    const existingValid = extractStoredBlob(
      existingAvatar?.value as StoredAvatarRecord | undefined
    );
    if (!existingValid) {
      settingStore.put({
        key: 'avatar',
        value: preparedAvatar as unknown as UserAvatar,
      } satisfies SettingRecord<'avatar'>);
    }
  }

  await txDone(tx, 'mengimpor cadangan data');

  for (const cover of preparedCovers) {
    const verified = await getCover(cover.bookId);
    if (!verified || verified.size !== cover.byteLength) {
      throw new DatabaseError(
        'Verifikasi impor sampul buku gagal: ukuran berkas tidak cocok.'
      );
    }
  }
  if (preparedAvatar && mode === 'replace') {
    const verifiedAvatar = await getAvatar();
    if (!verifiedAvatar || verifiedAvatar.blob.size !== preparedAvatar.byteLength) {
      throw new DatabaseError(
        'Verifikasi impor foto profil gagal: ukuran berkas tidak cocok.'
      );
    }
  }

  emitStoreChanges([
    'books',
    'covers',
    'pdfs',
    'readerState',
    'progressLogs',
    'notes',
    'settings',
  ]);
}

/** Menghapus seluruh data aplikasi secara atomik dan mengembalikan kondisi awal. */
export async function resetAllDataAtomic(): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(
    [
      STORES.books,
      STORES.covers,
      STORES.pdfs,
      STORES.readerState,
      STORES.progressLogs,
      STORES.notes,
      STORES.settings,
    ],
    'readwrite'
  );

  tx.objectStore(STORES.books).clear();
  tx.objectStore(STORES.covers).clear();
  tx.objectStore(STORES.pdfs).clear();
  tx.objectStore(STORES.readerState).clear();
  tx.objectStore(STORES.progressLogs).clear();
  tx.objectStore(STORES.notes).clear();
  tx.objectStore(STORES.settings).clear();

  await txDone(tx, 'mereset seluruh data aplikasi');
  emitStoreChanges([
    'books',
    'covers',
    'pdfs',
    'readerState',
    'progressLogs',
    'notes',
    'settings',
  ]);
}

// ---- Migrasi Sekali Jalan dari Proyek Lama (same-origin localStorage) ----

interface LegacyQuote {
  text?: string;
  page?: string | number;
}

interface LegacyLogEntry {
  date?: string;
  pages?: number;
}

interface LegacyBook {
  id?: string;
  title?: string;
  author?: string;
  pages?: number | null;
  tags?: string[];
  isbn?: string;
  notes?: string;
  status?: string;
  progress?: number;
  rating?: number;
  dateStarted?: string | null;
  dateFinished?: string | null;
  dateAdded?: string | null;
  coverData?: string;
  quotes?: LegacyQuote[];
  readingLog?: LegacyLogEntry[];
}

interface LegacyProfile {
  id?: string;
  name?: string;
  created?: string;
  readingGoals?: Record<string, number>;
  data?: {
    books?: LegacyBook[];
  };
}

function mapLegacyStatus(raw: string | undefined): BookStatus {
  if (raw === 'reading') return 'reading';
  if (raw === 'read') return 'read';
  if (raw === 'dnf') return 'paused';
  return 'want';
}

function makeMigrationId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Mencoba migrasi satu kali dari localStorage proyek lama (jika berjalan di origin yang sama).
 * Mengembalikan jumlah buku yang berhasil dimigrasi.
 */
export async function migrateLegacyLocalStorageOnce(): Promise<number> {
  const alreadyMigrated = await getSetting('legacyMigrated');
  if (alreadyMigrated) return 0;

  try {
    const existingBooks = await getAllBooks();
    if (existingBooks.length > 0) {
      await setSetting('legacyMigrated', true);
      return 0;
    }

    const profilesRaw = localStorage.getItem('bookTrackerProfiles_v1');
    const singleRaw = localStorage.getItem('bookTrackerData_v1');
    if (!profilesRaw && !singleRaw) {
      await setSetting('legacyMigrated', true);
      return 0;
    }

    let legacyBooks: LegacyBook[] = [];
    let legacyProfile: LegacyProfile | null = null;

    if (profilesRaw) {
      const parsed = JSON.parse(profilesRaw) as {
        activeId?: string;
        profiles?: LegacyProfile[];
      };
      const profiles = Array.isArray(parsed?.profiles) ? parsed.profiles : [];
      legacyProfile =
        profiles.find((p) => p.id === parsed.activeId) ?? profiles[0] ?? null;
      if (legacyProfile?.data && Array.isArray(legacyProfile.data.books)) {
        legacyBooks = legacyProfile.data.books;
      }
    } else if (singleRaw) {
      const parsed = JSON.parse(singleRaw) as { books?: LegacyBook[] };
      if (Array.isArray(parsed?.books)) {
        legacyBooks = parsed.books;
      }
    }

    if (legacyBooks.length === 0) {
      await setSetting('legacyMigrated', true);
      return 0;
    }

    const nowIso = new Date().toISOString();
    const db = await openDatabase();
    const tx = db.transaction(
      [STORES.books, STORES.covers, STORES.progressLogs, STORES.notes, STORES.settings],
      'readwrite'
    );

    const bookStore = tx.objectStore(STORES.books);
    const coverStore = tx.objectStore(STORES.covers);
    const logStore = tx.objectStore(STORES.progressLogs);
    const noteStore = tx.objectStore(STORES.notes);
    const settingStore = tx.objectStore(STORES.settings);

    let migratedCount = 0;

    for (const rawBook of legacyBooks) {
      if (!rawBook || typeof rawBook !== 'object') continue;
      const bookId = rawBook.id ? String(rawBook.id) : makeMigrationId('bk');
      const totalPages =
        typeof rawBook.pages === 'number' && rawBook.pages > 0
          ? Math.round(rawBook.pages)
          : null;
      const status = mapLegacyStatus(rawBook.status);

      const rawLogs = Array.isArray(rawBook.readingLog) ? rawBook.readingLog : [];
      let cumulativePage = 0;
      const convertedLogs: ProgressLog[] = [];

      for (const entry of rawLogs) {
        if (!entry || !isValidYmd(entry.date) || !entry.date) continue;
        const delta =
          typeof entry.pages === 'number' && entry.pages > 0
            ? Math.round(entry.pages)
            : 0;
        if (delta <= 0) continue;

        cumulativePage += delta;
        const page =
          totalPages !== null ? Math.min(totalPages, cumulativePage) : null;
        const percent =
          totalPages !== null && page !== null
            ? Math.min(100, Math.round((page / totalPages) * 100))
            : Math.min(100, Math.max(0, Math.round(rawBook.progress ?? 0)));

        convertedLogs.push({
          id: makeMigrationId('log'),
          bookId,
          date: entry.date,
          page,
          percent,
          pagesRead: delta,
          note: '',
          createdAt: `${entry.date}T12:00:00.000Z`,
        });
      }

      const recomputedLogs = recomputeLogSeries(convertedLogs, totalPages);
      const latestLog = recomputedLogs[recomputedLogs.length - 1];
      const fallbackPercent =
        status === 'read'
          ? 100
          : Math.min(100, Math.max(0, Math.round(rawBook.progress ?? 0)));
      const percent = latestLog ? latestLog.percent : fallbackPercent;
      const currentPage = latestLog?.page
        ? latestLog.page
        : totalPages !== null
          ? Math.round((percent / 100) * totalPages)
          : 0;

      const createdYmd = isValidYmd(rawBook.dateAdded) ? rawBook.dateAdded! : today();
      const rating =
        typeof rawBook.rating === 'number' && rawBook.rating >= 1 && rawBook.rating <= 5
          ? Math.round(rawBook.rating)
          : null;

      const book: Book = {
        id: bookId,
        title: String(rawBook.title ?? 'Tanpa Judul').trim() || 'Tanpa Judul',
        author: String(rawBook.author ?? '').trim(),
        totalPages,
        genre: Array.isArray(rawBook.tags) ? rawBook.tags.slice(0, 3).join(', ') : '',
        publisher: '',
        year: null,
        isbn: String(rawBook.isbn ?? '').trim(),
        synopsis: '',
        status,
        currentPage,
        percent,
        rating,
        startedAt: isValidYmd(rawBook.dateStarted) ? rawBook.dateStarted! : null,
        finishedAt: isValidYmd(rawBook.dateFinished) ? rawBook.dateFinished! : null,
        createdAt: `${createdYmd}T00:00:00.000Z`,
        updatedAt: nowIso,
      };

      bookStore.put(book);

      for (const log of recomputedLogs) {
        logStore.put(log);
      }

      if (typeof rawBook.coverData === 'string' && rawBook.coverData.startsWith('data:image/')) {
        const blob = dataUrlToBlob(rawBook.coverData);
        if (blob) {
          coverStore.put({ bookId, blob } satisfies BookCover);
        }
      }

      if (typeof rawBook.notes === 'string' && rawBook.notes.trim()) {
        noteStore.put({
          id: makeMigrationId('note'),
          bookId,
          type: 'note',
          text: rawBook.notes.trim(),
          page: null,
          favorite: false,
          createdAt: nowIso,
          updatedAt: nowIso,
        } satisfies BookNote);
      }

      if (Array.isArray(rawBook.quotes)) {
        for (const q of rawBook.quotes) {
          if (!q || typeof q.text !== 'string' || !q.text.trim()) continue;
          const parsedPage = q.page ? Number(q.page) : NaN;
          noteStore.put({
            id: makeMigrationId('quote'),
            bookId,
            type: 'quote',
            text: q.text.trim(),
            page: Number.isFinite(parsedPage) && parsedPage > 0 ? Math.round(parsedPage) : null,
            favorite: true,
            createdAt: nowIso,
            updatedAt: nowIso,
          } satisfies BookNote);
        }
      }

      migratedCount += 1;
    }

    const currentYear = new Date().getFullYear();
    const legacyTarget = legacyProfile?.readingGoals?.[String(currentYear)];
    if (typeof legacyTarget === 'number' && legacyTarget > 0) {
      settingStore.put({
        key: 'yearlyGoal',
        value: { year: currentYear, target: Math.round(legacyTarget) },
      } satisfies SettingRecord<'yearlyGoal'>);
    }

    settingStore.put({
      key: 'legacyMigrated',
      value: true,
    } satisfies SettingRecord<'legacyMigrated'>);

    await txDone(tx, 'memigrasi data proyek lama');
    return migratedCount;
  } catch (err) {
    console.warn('Migrasi data lama dilewati:', err);
    try {
      await setSetting('legacyMigrated', true);
    } catch {
      // Abaikan kegagalan penandaan migrasi
    }
    return 0;
  }
}
