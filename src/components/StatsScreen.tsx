import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import gsap from 'gsap';
import type { Book, BookStatus, ProgressLog, YearlyGoal } from '../types';
import {
  DatabaseError,
  getAllBooks,
  getAllProgressLogs,
  getYearlyGoal,
} from '../db/indexedDB';
import { useOnStoresChange } from '../db/dbEvents';
import { computeStatsSummary, STATUS_LABELS } from '../utils/bookHelpers';
import { formatDateId, today } from '../utils/dateHelpers';
import { navigate } from '../utils/router';
import { Card } from './UI';

const STATUS_ITEMS: readonly { status: BookStatus; cardClass: string }[] = [
  { status: 'want', cardClass: 'bg-[var(--beige)] text-[var(--ink)] border-transparent' },
  { status: 'reading', cardClass: 'bg-[var(--terracotta)] text-[var(--ink)] border-transparent' },
  { status: 'paused', cardClass: 'bg-transparent text-[var(--ink)] border-[var(--ink)]' },
  { status: 'read', cardClass: 'bg-[var(--ink)] text-[var(--cream)] border-[var(--ink)]' },
];

export function StatsScreen() {
  const containerRef = useRef<HTMLElement | null>(null);
  const [books, setBooks] = useState<Book[]>([]);
  const [logs, setLogs] = useState<ProgressLog[]>([]);
  const [yearlyGoal, setYearlyGoal] = useState<YearlyGoal | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadStats = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setErrorMsg(null);
    try {
      const [allBooks, allLogs, goal] = await Promise.all([
        getAllBooks(),
        getAllProgressLogs(),
        getYearlyGoal(),
      ]);
      setBooks(allBooks);
      setLogs(allLogs);
      setYearlyGoal(goal ?? null);
    } catch (err) {
      if (err instanceof DatabaseError) {
        setErrorMsg(err.userMessage);
      } else {
        setErrorMsg('Gagal memuat statistik.');
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStats(false);
  }, [loadStats]);

  useOnStoresChange(['books', 'progressLogs', 'settings'], () => {
    void loadStats(true);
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

  const summary = useMemo(
    () => computeStatsSummary(books, logs, yearlyGoal, today()),
    [books, logs, yearlyGoal]
  );

  return (
    <section ref={containerRef} className="page-stack">
      <header>
        <h1 className="page-title">
          Statistik
        </h1>
        <p className="text-xs text-[var(--ink-70)] m-0 mt-0.5">
          Ringkasan aktivitas membaca berdasarkan catatan lokalmu.
        </p>
      </header>

      {errorMsg ? (
        <p role="alert" className="alert-banner-terracotta m-0 font-semibold">
          {errorMsg}
        </p>
      ) : null}

      {loading ? (
        <p className="text-[13px] text-[var(--ink-70)] py-4 m-0">
          Menghitung statistik...
        </p>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Card className="space-y-1.5">
              <span className="block text-xs font-semibold text-[var(--ink-70)]">
                Selesai tahun {summary.goalSummary.year}
              </span>
              <div className="flex items-baseline gap-1.5 flex-wrap">
                <span className="stat-number text-[var(--terracotta)]">
                  {summary.goalSummary.finishedThisYear}
                </span>
                <span className="text-xs font-semibold text-[var(--ink-70)] tabular-nums">
                  {summary.goalSummary.target !== null
                    ? `dari ${summary.goalSummary.target} buku`
                    : 'buku'}
                </span>
              </div>
              {summary.goalSummary.percent !== null ? (
                <div className="space-y-1">
                  <div className="w-full h-1.5 rounded-[var(--radius-full)] bg-[var(--beige)] overflow-hidden">
                    <div
                      className="h-full bg-[var(--ink)]"
                      style={{ width: `${summary.goalSummary.percent}%` }}
                    />
                  </div>
                  <span className="block text-xs font-semibold text-[var(--ink-70)] tabular-nums">
                    {summary.goalSummary.percent}% ({summary.goalSummary.statusLabel})
                  </span>
                </div>
              ) : (
                <div className="pt-1.5">
                  <button
                    type="button"
                    onClick={() => navigate('/profile')}
                    className="touch-expand inline-flex items-center text-xs font-semibold text-[var(--ink)] underline bg-transparent border-0 p-0 cursor-pointer"
                  >
                    Atur target tahunan di Profil
                  </button>
                </div>
              )}
            </Card>

            <Card className="space-y-1.5">
              <span className="block text-xs font-semibold text-[var(--ink-70)]">
                Halaman 30 hari terakhir
              </span>
              <div className="flex items-baseline gap-1.5 flex-wrap">
                <span className="stat-number text-[var(--ink)]">
                  {summary.pagesLast30.toLocaleString('id-ID')}
                </span>
                <span className="text-xs font-semibold text-[var(--ink-70)]">
                  hal.
                </span>
              </div>
              <p className="text-xs text-[var(--ink-70)] m-0 tabular-nums">
                Rata-rata {(summary.pagesLast30 / 30).toFixed(1)} hal./hari
              </p>
            </Card>

            <Card className="space-y-1.5">
              <span className="block text-xs font-semibold text-[var(--ink-70)]">
                Streak membaca
              </span>
              <div className="flex items-baseline gap-1.5 flex-wrap">
                <span className="stat-number text-[var(--terracotta)]">
                  {summary.streak.currentStreak}
                </span>
                <span className="text-xs font-semibold text-[var(--ink-70)]">
                  hari
                </span>
              </div>
              <p className="text-xs text-[var(--ink-70)] m-0 tabular-nums">
                Rekor: {summary.streak.longestStreak} hari ({summary.streak.totalActiveDays} aktif)
              </p>
            </Card>
          </div>

          <section aria-labelledby="status-counts-heading">
            <h2 id="status-counts-heading" className="section-title mb-2">
              Jumlah Buku per Status
            </h2>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {STATUS_ITEMS.map(({ status, cardClass }) => (
                <div
                  key={status}
                  className={`p-3 rounded-[var(--radius-md)] border space-y-1 ${cardClass}`}
                >
                  <span className="block text-xs font-semibold">
                    {STATUS_LABELS[status]}
                  </span>
                  <span className="block stat-number">
                    {summary.statusCounts[status]}
                  </span>
                </div>
              ))}
            </div>
          </section>

          <section aria-labelledby="weekly-12-heading">
            <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2">
              <h2 id="weekly-12-heading" className="section-title">
                Halaman per Minggu (12 Minggu Terakhir)
              </h2>
              <span className="text-xs text-[var(--ink-70)]">
                Angka per batang
              </span>
            </div>

            <Card className="overflow-x-auto no-scrollbar">
              <svg
                role="img"
                aria-label="Grafik batang halaman dibaca selama 12 minggu terakhir"
                width={624}
                height={140}
                viewBox="0 0 624 140"
                className="w-[624px] h-[140px] block mx-auto"
              >
                <line
                  x1="12"
                  y1="116"
                  x2="612"
                  y2="116"
                  stroke="var(--ink-50)"
                  strokeWidth="1"
                />

                {summary.weeklyBars.map((bar, idx) => {
                  const slotWidth = 600 / 12;
                  const barWidth = 28;
                  const x = 12 + idx * slotWidth + (slotWidth - barWidth) / 2;
                  const maxH = 96;
                  const h =
                    bar.pages > 0
                      ? Math.max(6, Math.round((bar.pages / summary.maxWeeklyPages) * maxH))
                      : 2;
                  const y = 116 - h;
                  const fill =
                    idx === summary.weeklyBars.length - 1
                      ? 'var(--ink)'
                      : 'var(--terracotta)';

                  return (
                    <g key={bar.startDate}>
                      <title>
                        {`${formatDateId(bar.startDate)} - ${formatDateId(
                          bar.endDate
                        )}: ${bar.pages} halaman`}
                      </title>
                      <rect
                        x={x}
                        y={y}
                        width={barWidth}
                        height={h}
                        rx="3"
                        fill={fill}
                      />
                      <text
                        x={x + barWidth / 2}
                        y={y - 5}
                        textAnchor="middle"
                        fill="var(--ink)"
                        fontSize="11"
                        fontWeight="600"
                      >
                        {bar.pages}
                      </text>
                      <text
                        x={x + barWidth / 2}
                        y="132"
                        textAnchor="middle"
                        fill="var(--ink-70)"
                        fontSize="11"
                      >
                        {bar.label}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </Card>
          </section>
        </>
      )}
    </section>
  );
}
