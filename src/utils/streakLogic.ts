import type { ProgressLog } from '../types';
import { daysAgo, diffDays, isValidYmd, today } from './dateHelpers';

export interface StreakSummary {
  currentStreak: number;
  longestStreak: number;
  totalActiveDays: number;
  loggedToday: boolean;
}

/**
 * Menghitung streak hari membaca berturut-turut dari daftar log progres.
 * Sederhana tanpa fitur freeze: hari terhitung aktif jika ada minimal satu log pada tanggal tersebut.
 */
export function calculateReadingStreak(
  logs: readonly ProgressLog[],
  referenceDate: string = today()
): StreakSummary {
  const activeDates = new Set<string>();
  for (const log of logs) {
    if (isValidYmd(log.date) && log.date <= referenceDate) {
      activeDates.add(log.date);
    }
  }

  if (activeDates.size === 0) {
    return {
      currentStreak: 0,
      longestStreak: 0,
      totalActiveDays: 0,
      loggedToday: false,
    };
  }

  const loggedToday = activeDates.has(referenceDate);
  let currentStreak = 0;
  let cursor = loggedToday ? referenceDate : daysAgo(1, referenceDate);

  while (activeDates.has(cursor)) {
    currentStreak += 1;
    cursor = daysAgo(1, cursor);
  }

  const sortedDates = Array.from(activeDates).sort();
  let longestStreak = 0;
  let run = 0;
  let prevDate: string | null = null;

  for (const date of sortedDates) {
    if (prevDate !== null && diffDays(prevDate, date) === 1) {
      run += 1;
    } else {
      run = 1;
    }
    if (run > longestStreak) {
      longestStreak = run;
    }
    prevDate = date;
  }

  return {
    currentStreak,
    longestStreak,
    totalActiveDays: activeDates.size,
    loggedToday,
  };
}

export type StreakStatusLabel = 'Aktif' | 'Catat hari ini' | 'Belum ada';

/** Mengembalikan label status streak untuk ringkasan dashboard. */
export function getStreakStatusLabel(streak: StreakSummary): StreakStatusLabel {
  if (streak.currentStreak <= 0) return 'Belum ada';
  return streak.loggedToday ? 'Aktif' : 'Catat hari ini';
}
