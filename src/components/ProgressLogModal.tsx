import { useEffect, useMemo, useState, type FormEvent } from 'react';
import type { Book, ProgressLog } from '../types';
import { DatabaseError, saveBookAndLogsAtomic } from '../db/indexedDB';
import {
  addProgressLogToBook,
  clampPage,
  clampPercent,
  createId,
  recalculateBookAfterLogMutation,
  recomputeLogSeries,
  type LogMutationOutcome,
} from '../utils/bookHelpers';
import { isValidYmd, today } from '../utils/dateHelpers';
import { DateField, Field, Input } from './FormFields';
import { Modal, ModalFooter } from './Modal';
import { Button } from './UI';

interface ProgressLogModalProps {
  open: boolean;
  book: Book;
  existingLogs: readonly ProgressLog[];
  editingLog?: ProgressLog | null;
  onClose: () => void;
  onSaved: (outcome: LogMutationOutcome) => void;
}

type LogInputMode = 'page' | 'percent';

export function ProgressLogModal({
  open,
  book,
  existingLogs,
  editingLog,
  onClose,
  onSaved,
}: ProgressLogModalProps) {
  const hasTotalPages = book.totalPages !== null && book.totalPages > 0;

  const [date, setDate] = useState(today());
  const [mode, setMode] = useState<LogInputMode>(hasTotalPages ? 'page' : 'percent');
  const [valueInput, setValueInput] = useState('');
  const [note, setNote] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;

    if (editingLog) {
      setDate(editingLog.date);
      if (hasTotalPages && editingLog.page !== null) {
        setMode('page');
        setValueInput(String(editingLog.page));
      } else {
        setMode('percent');
        setValueInput(String(editingLog.percent));
      }
      setNote(editingLog.note);
    } else {
      setDate(today());
      setMode(hasTotalPages ? 'page' : 'percent');
      setValueInput(
        hasTotalPages
          ? book.currentPage > 0
            ? String(book.currentPage)
            : ''
          : book.percent > 0
            ? String(book.percent)
            : ''
      );
      setNote('');
    }
    setErrorMsg(null);
  }, [open, editingLog, hasTotalPages, book.currentPage, book.percent]);

  const preview = useMemo(() => {
    const raw = valueInput.trim();
    if (!raw || !isValidYmd(date)) return null;
    const num = Number(raw);
    if (!Number.isFinite(num)) return null;

    const nowIso = editingLog?.createdAt ?? new Date().toISOString();
    const targetId = editingLog?.id ?? '__preview__';

    let targetPage: number | null = null;
    let targetPercent = 0;

    if (mode === 'page' && hasTotalPages && book.totalPages) {
      const p = Math.round(num);
      if (p < 0 || p > book.totalPages) return null;
      targetPage = p;
      targetPercent = clampPercent((p / book.totalPages) * 100);
    } else {
      const pct = Math.round(num);
      if (pct < 0 || pct > 100) return null;
      targetPercent = pct;
      targetPage =
        hasTotalPages && book.totalPages
          ? clampPage(Math.round((pct / 100) * book.totalPages), book.totalPages)
          : null;
    }

    const baseLogs = editingLog
      ? existingLogs.filter((l) => l.id !== editingLog.id)
      : existingLogs;

    const candidate: ProgressLog = {
      id: targetId,
      bookId: book.id,
      date,
      page: targetPage,
      percent: targetPercent,
      pagesRead: 0,
      note: note.trim(),
      createdAt: nowIso,
    };

    const simulated = recomputeLogSeries([...baseLogs, candidate], book.totalPages);
    const entry = simulated.find((l) => l.id === targetId);
    if (!entry) return null;

    return {
      percent: entry.percent,
      page: entry.page,
      pagesRead: entry.pagesRead,
      isCorrection: Boolean(entry.isCorrection),
    };
  }, [valueInput, date, mode, hasTotalPages, book.totalPages, book.id, editingLog, existingLogs, note]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMsg(null);

    if (!isValidYmd(date)) {
      setErrorMsg('Tanggal log tidak valid.');
      return;
    }

    const raw = valueInput.trim();
    if (!raw) {
      setErrorMsg(
        mode === 'page'
          ? 'Masukkan nomor halaman saat ini.'
          : 'Masukkan persentase progres.'
      );
      return;
    }

    const num = Number(raw);
    if (!Number.isFinite(num)) {
      setErrorMsg('Nilai progres harus berupa angka.');
      return;
    }

    let resolvedPage: number | null = null;
    let resolvedPercent: number | null = null;

    if (mode === 'page' && hasTotalPages && book.totalPages) {
      const p = Math.round(num);
      if (p < 0 || p > book.totalPages) {
        setErrorMsg(`Halaman harus antara 0 sampai ${book.totalPages}.`);
        return;
      }
      resolvedPage = p;
      resolvedPercent = clampPercent((p / book.totalPages) * 100);
    } else {
      const pct = Math.round(num);
      if (pct < 0 || pct > 100) {
        setErrorMsg('Persentase harus antara 0 sampai 100.');
        return;
      }
      resolvedPercent = pct;
      if (hasTotalPages && book.totalPages) {
        resolvedPage = clampPage(
          Math.round((pct / 100) * book.totalPages),
          book.totalPages
        );
      }
    }

    setSaving(true);
    try {
      const nowIso = new Date().toISOString();
      let outcome: LogMutationOutcome;

      if (editingLog) {
        const updatedLogs = existingLogs.map((item) =>
          item.id === editingLog.id
            ? {
                ...item,
                date,
                page: resolvedPage,
                percent: resolvedPercent ?? 0,
                note: note.trim(),
              }
            : item
        );
        outcome = recalculateBookAfterLogMutation(book, updatedLogs, nowIso);
      } else {
        outcome = addProgressLogToBook(
          book,
          existingLogs,
          {
            id: createId('log'),
            bookId: book.id,
            date,
            page: resolvedPage,
            percent: resolvedPercent,
            note,
          },
          nowIso
        );
      }

      await saveBookAndLogsAtomic(outcome.book, outcome.logs);
      onSaved(outcome);
    } catch (err) {
      if (err instanceof DatabaseError) {
        setErrorMsg(err.userMessage);
      } else if (err instanceof Error) {
        setErrorMsg(err.message);
      } else {
        setErrorMsg('Gagal menyimpan log progres.');
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      title={editingLog ? 'Ubah Log Progres' : 'Catat Progres Membaca'}
      onClose={onClose}
      maxWidthClass="max-w-[420px]"
    >
      <form onSubmit={handleSubmit} noValidate className="form-stack">
        <Field id="log-date" label="Tanggal">
          <DateField
            id="log-date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </Field>

        <div>
          <span className="block text-xs font-semibold text-[var(--ink)] mb-1">
            Mode pencatatan
          </span>
          {hasTotalPages ? (
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setMode('page');
                  setErrorMsg(null);
                }}
                aria-pressed={mode === 'page'}
                className={`h-8 rounded-[var(--radius-control)] border text-xs font-semibold cursor-pointer transition-colors ${
                  mode === 'page'
                    ? 'bg-[var(--ink)] border-[var(--ink)] text-[var(--cream)]'
                    : 'bg-[var(--beige)] border-transparent text-[var(--ink)]'
                }`}
              >
                Halaman
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('percent');
                  setErrorMsg(null);
                }}
                aria-pressed={mode === 'percent'}
                className={`h-8 rounded-[var(--radius-control)] border text-xs font-semibold cursor-pointer transition-colors ${
                  mode === 'percent'
                    ? 'bg-[var(--ink)] border-[var(--ink)] text-[var(--cream)]'
                    : 'bg-[var(--beige)] border-transparent text-[var(--ink)]'
                }`}
              >
                Persen
              </button>
            </div>
          ) : (
            <p className="text-xs text-[var(--ink)] bg-[var(--beige)] rounded-[var(--radius-control)] px-3 py-2.5 m-0">
              Mode Persen aktif karena jumlah halaman total belum diisi.
            </p>
          )}
        </div>

        <Field
          id="log-value"
          label={
            mode === 'page' && hasTotalPages
              ? `Halaman saat ini (maksimal ${book.totalPages})`
              : 'Persentase saat ini (0 sampai 100)'
          }
        >
          <Input
            id="log-value"
            type="number"
            min={0}
            max={mode === 'page' && book.totalPages ? book.totalPages : 100}
            inputMode="numeric"
            autoFocus
            value={valueInput}
            onChange={(e) => {
              setValueInput(e.target.value);
              if (errorMsg) setErrorMsg(null);
            }}
            placeholder={mode === 'page' ? 'Contoh: 120' : 'Contoh: 45'}
            className="tabular-nums"
          />
        </Field>

        {preview ? (
          <div
            className={`px-3 py-2 rounded-[var(--radius-control)] border text-xs ${
              preview.isCorrection
                ? 'bg-[var(--terracotta)] text-[var(--ink)] border-[var(--ink)]'
                : 'bg-[var(--beige)] text-[var(--ink)] border-transparent'
            }`}
          >
            {preview.isCorrection ? (
              <p className="m-0 font-semibold">
                Peringatan: nilai lebih kecil dari log sebelumnya, akan dicatat sebagai koreksi mundur ({preview.percent}%).
              </p>
            ) : (
              <p className="m-0">
                {preview.pagesRead > 0
                  ? `Naik ${preview.pagesRead} halaman (${preview.percent}%).`
                  : `Progres tercatat ${preview.percent}%${
                      preview.page !== null ? ` (hal. ${preview.page})` : ''
                    }.`}
              </p>
            )}
          </div>
        ) : null}

        <Field id="log-note" label="Catatan singkat (opsional)">
          <Input
            id="log-note"
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Contoh: Bab 4 selesai sebelum tidur"
          />
        </Field>

        {errorMsg ? (
          <p role="alert" className="alert-banner-terracotta m-0 font-semibold">
            {errorMsg}
          </p>
        ) : null}

        <ModalFooter>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Batal
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? 'Menyimpan...' : 'Simpan Log'}
          </Button>
        </ModalFooter>
      </form>
    </Modal>
  );
}
