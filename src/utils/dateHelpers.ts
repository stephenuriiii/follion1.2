const BULAN_PENDEK = [
  'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun',
  'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des',
];

const BULAN_PANJANG = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

const HARI_PANJANG = [
  'Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu',
];

const HARI_MINGGU_SENIN_PENDEK = [
  'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min',
];

const HARI_MINGGU_SENIN_PANJANG = [
  'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu',
];

const YMD_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Mengubah objek Date menjadi string YYYY-MM-DD menggunakan zona waktu lokal.
 * Jangan gunakan toISOString() untuk tanggal harian agar tidak meleset di UTC+7.
 */
export function toLocalYmd(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Mengembalikan tanggal hari ini (waktu lokal) dalam format YYYY-MM-DD. */
export function today(): string {
  return toLocalYmd(new Date());
}

/** Mem-parse YYYY-MM-DD ke objek Date lokal (pukul 00:00) dan menolak tanggal tidak valid. */
export function parseYmd(ymd: string | null | undefined): Date | null {
  if (!ymd) return null;
  const match = YMD_RE.exec(String(ymd).trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null;
  }
  return date;
}

export function isValidYmd(ymd: string | null | undefined): boolean {
  return parseYmd(ymd) !== null;
}

/** Mengembalikan tanggal N hari yang lalu dari tanggal acuan (default hari ini). */
export function daysAgo(days: number, fromYmd?: string): string {
  const base = fromYmd ? parseYmd(fromYmd) : new Date();
  const ref = base ?? new Date();
  const target = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() - days);
  return toLocalYmd(target);
}

/** Menghitung selisih hari bulat (toYmd - fromYmd) secara aman tanpa terpengaruh DST. */
export function diffDays(fromYmd: string, toYmd: string): number {
  const a = parseYmd(fromYmd);
  const b = parseYmd(toYmd);
  if (!a || !b) return 0;
  const utcA = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
  const utcB = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
  return Math.round((utcB - utcA) / 86_400_000);
}

/** Memformat tanggal YYYY-MM-DD ke tampilan bahasa Indonesia. */
export function formatDateId(
  ymd: string | null | undefined,
  style: 'short' | 'long' | 'numeric' = 'short'
): string {
  const d = parseYmd(ymd);
  if (!d) return '';
  const day = d.getDate();
  const monthIdx = d.getMonth();
  const year = d.getFullYear();
  if (style === 'numeric') {
    return `${String(day).padStart(2, '0')}/${String(monthIdx + 1).padStart(2, '0')}/${year}`;
  }
  const monthName = style === 'long' ? BULAN_PANJANG[monthIdx] : BULAN_PENDEK[monthIdx];
  return `${day} ${monthName ?? ''} ${year}`;
}

/** Menambahkan sejumlah hari pada YYYY-MM-DD lokal. */
export function addDaysYmd(ymd: string, days: number): string {
  const base = parseYmd(ymd) ?? new Date();
  const target = new Date(
    base.getFullYear(),
    base.getMonth(),
    base.getDate() + days
  );
  return toLocalYmd(target);
}

/** Sapaan waktu lokal sesuai rentang jam Indonesia. */
export function getGreetingByHour(date: Date = new Date()): string {
  const hour = date.getHours();
  if (hour >= 4 && hour <= 10) return 'Selamat pagi';
  if (hour >= 11 && hour <= 14) return 'Selamat siang';
  if (hour >= 15 && hour <= 17) return 'Selamat sore';
  return 'Selamat malam';
}

/** Format hari dan tanggal lengkap bahasa Indonesia, misalnya "Senin, 14 Desember 2026". */
export function formatTodayLongId(date: Date = new Date()): string {
  const dayName = HARI_PANJANG[date.getDay()] ?? '';
  const day = date.getDate();
  const monthName = BULAN_PANJANG[date.getMonth()] ?? '';
  const year = date.getFullYear();
  return `${dayName}, ${day} ${monthName} ${year}`;
}

/** Menghitung hari ke-n dalam tahun berjalan dan jumlah total hari pada tahun tersebut. */
export function getYearProgressInfo(ymd: string = today()): {
  year: number;
  dayOfYear: number;
  totalDaysInYear: number;
} {
  const d = parseYmd(ymd) ?? new Date();
  const year = d.getFullYear();
  const startUtc = Date.UTC(year, 0, 1);
  const currentUtc = Date.UTC(year, d.getMonth(), d.getDate());
  const nextYearUtc = Date.UTC(year + 1, 0, 1);
  const dayOfYear = Math.floor((currentUtc - startUtc) / 86_400_000) + 1;
  const totalDaysInYear = Math.round((nextYearUtc - startUtc) / 86_400_000);
  return { year, dayOfYear, totalDaysInYear };
}

/** Mengembalikan 7 hari Senin sampai Minggu dari minggu yang memuat tanggal acuan. */
export function getCurrentWeekDates(
  referenceYmd: string = today()
): Array<{
  date: string;
  shortLabel: string;
  fullLabel: string;
  isToday: boolean;
}> {
  const ref = parseYmd(referenceYmd) ?? new Date();
  const jsDay = ref.getDay();
  const mondayOffset = jsDay === 0 ? 6 : jsDay - 1;
  const mondayYmd = daysAgo(mondayOffset, toLocalYmd(ref));

  const result: Array<{
    date: string;
    shortLabel: string;
    fullLabel: string;
    isToday: boolean;
  }> = [];

  for (let i = 0; i < 7; i += 1) {
    const date = addDaysYmd(mondayYmd, i);
    result.push({
      date,
      shortLabel: HARI_MINGGU_SENIN_PENDEK[i] ?? '',
      fullLabel: HARI_MINGGU_SENIN_PANJANG[i] ?? '',
      isToday: date === referenceYmd,
    });
  }
  return result;
}

/** Format tanggal relatif (Hari ini, Kemarin, N hari lalu, lalu tanggal lengkap). */
export function formatRelativeDateId(
  ymd: string,
  referenceYmd: string = today()
): string {
  if (!isValidYmd(ymd)) return '';
  const diff = diffDays(ymd, referenceYmd);
  if (diff === 0) return 'Hari ini';
  if (diff === 1) return 'Kemarin';
  if (diff > 1 && diff <= 6) return `${diff} hari lalu`;
  return formatDateId(ymd, 'long');
}
