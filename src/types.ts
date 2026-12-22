export type BookStatus = 'want' | 'reading' | 'paused' | 'read';

export type NoteType = 'note' | 'quote';

export type UserPurpose =
  | 'daily_log'
  | 'yearly_goal'
  | 'study_research'
  | 'collection';

export interface Book {
  id: string;
  title: string;
  author: string;
  totalPages: number | null;
  genre: string;
  publisher: string;
  year: number | null;
  isbn: string;
  synopsis: string;
  status: BookStatus;
  currentPage: number;
  percent: number;
  rating: number | null;
  startedAt: string | null;
  finishedAt: string | null;
  hasPdf?: boolean;
  pdfFileName?: string | null;
  pdfSizeBytes?: number | null;
  imageVersion?: number;
  createdAt: string;
  updatedAt: string;
}

export interface BookCover {
  bookId: string;
  blob: Blob;
}

export interface BookPdf {
  bookId: string;
  blob: Blob;
  fileName: string;
  sizeBytes: number;
  totalPages: number;
  updatedAt: string;
}

export interface BookPdfMeta {
  bookId: string;
  fileName: string;
  sizeBytes: number;
  totalPages: number;
  updatedAt: string;
}

export interface ReaderState {
  bookId: string;
  page: number;
  totalPages: number;
  updatedAt: string;
  sessionLogId?: string;
}

export interface ProgressLog {
  id: string;
  bookId: string;
  date: string; // YYYY-MM-DD waktu lokal
  page: number | null;
  percent: number; // 0..100
  pagesRead: number;
  isCorrection?: boolean;
  note: string;
  createdAt: string;
}

export interface BookNote {
  id: string;
  bookId: string;
  type: NoteType;
  text: string;
  page?: number | null;
  favorite: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface UserProfile {
  name: string;
  purpose: UserPurpose;
  createdAt: string;
  onboarded: boolean;
}

export interface UserAvatar {
  blob: Blob;
  updatedAt: string;
}

export interface YearlyGoal {
  year: number;
  target: number;
}

export interface SettingsMap {
  profile: UserProfile;
  avatar: UserAvatar;
  yearlyGoal: YearlyGoal;
  storagePersisted: boolean;
  legacyMigrated: boolean;
}

export type SettingKey = keyof SettingsMap;

export interface SettingRecord<K extends SettingKey = SettingKey> {
  key: K;
  value: SettingsMap[K];
}
