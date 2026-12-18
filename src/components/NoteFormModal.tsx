import { useEffect, useState, type FormEvent } from 'react';
import type { Book, BookNote, NoteType } from '../types';
import { DatabaseError, putNote } from '../db/indexedDB';
import { createId } from '../utils/bookHelpers';
import { Field, Input, Select, Textarea } from './FormFields';
import { Modal, ModalFooter } from './Modal';
import { Button } from './UI';

interface NoteFormModalProps {
  open: boolean;
  books?: readonly Book[];
  fixedBookId?: string;
  editingNote?: BookNote | null;
  onClose: () => void;
  onSaved: (note: BookNote) => void;
}

export function NoteFormModal({
  open,
  books = [],
  fixedBookId,
  editingNote,
  onClose,
  onSaved,
}: NoteFormModalProps) {
  const [bookId, setBookId] = useState(fixedBookId ?? '');
  const [type, setType] = useState<NoteType>('note');
  const [text, setText] = useState('');
  const [pageInput, setPageInput] = useState('');
  const [favorite, setFavorite] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (editingNote) {
      setBookId(editingNote.bookId);
      setType(editingNote.type);
      setText(editingNote.text);
      setPageInput(editingNote.page != null ? String(editingNote.page) : '');
      setFavorite(editingNote.favorite);
    } else {
      setBookId(fixedBookId ?? books[0]?.id ?? '');
      setType('note');
      setText('');
      setPageInput('');
      setFavorite(false);
    }
    setErrorMsg(null);
  }, [open, editingNote, fixedBookId, books]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMsg(null);

    if (!bookId) {
      setErrorMsg('Pilih buku terlebih dahulu.');
      return;
    }

    const trimmed = text.trim();
    if (!trimmed) {
      setErrorMsg(
        type === 'quote' ? 'Teks kutipan wajib diisi.' : 'Teks catatan wajib diisi.'
      );
      return;
    }

    let parsedPage: number | null = null;
    if (pageInput.trim()) {
      const p = Number(pageInput.trim());
      if (!Number.isInteger(p) || p < 1 || p > 99999) {
        setErrorMsg('Nomor halaman harus berupa angka bulat minimal 1.');
        return;
      }
      parsedPage = p;
    }

    setSaving(true);
    try {
      const nowIso = new Date().toISOString();
      const record: BookNote = editingNote
        ? {
            ...editingNote,
            bookId,
            type,
            text: trimmed,
            page: parsedPage,
            favorite,
            updatedAt: nowIso,
          }
        : {
            id: createId(type),
            bookId,
            type,
            text: trimmed,
            page: parsedPage,
            favorite,
            createdAt: nowIso,
            updatedAt: nowIso,
          };

      await putNote(record);
      onSaved(record);
    } catch (err) {
      if (err instanceof DatabaseError) {
        setErrorMsg(err.userMessage);
      } else {
        setErrorMsg('Gagal menyimpan catatan.');
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      title={editingNote ? 'Ubah Catatan' : 'Tambah Catatan atau Kutipan'}
      onClose={onClose}
      maxWidthClass="max-w-[420px]"
    >
      <form onSubmit={handleSubmit} noValidate className="form-stack">
        {!fixedBookId ? (
          <Field id="note-book-select" label="Buku">
            <Select
              id="note-book-select"
              value={bookId}
              onChange={(e) => setBookId(e.target.value)}
              disabled={Boolean(editingNote)}
            >
              {books.length === 0 ? (
                <option value="">Belum ada buku</option>
              ) : null}
              {books.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.title}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}

        <div>
          <span className="block text-xs font-semibold text-[var(--ink)] mb-1">
            Jenis
          </span>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setType('note')}
              aria-pressed={type === 'note'}
              className={`h-8 rounded-[var(--radius-control)] border text-xs font-semibold cursor-pointer transition-colors ${
                type === 'note'
                  ? 'bg-[var(--ink)] border-[var(--ink)] text-[var(--cream)]'
                  : 'bg-[var(--beige)] border-transparent text-[var(--ink)]'
              }`}
            >
              Catatan
            </button>
            <button
              type="button"
              onClick={() => setType('quote')}
              aria-pressed={type === 'quote'}
              className={`h-8 rounded-[var(--radius-control)] border text-xs font-semibold cursor-pointer transition-colors ${
                type === 'quote'
                  ? 'bg-[var(--ink)] border-[var(--ink)] text-[var(--cream)]'
                  : 'bg-[var(--beige)] border-transparent text-[var(--ink)]'
              }`}
            >
              Kutipan
            </button>
          </div>
        </div>

        <Field
          id="note-text"
          label={type === 'quote' ? 'Isi kutipan' : 'Isi catatan'}
          required
        >
          <Textarea
            id="note-text"
            rows={3}
            required
            autoFocus
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              if (errorMsg) setErrorMsg(null);
            }}
            placeholder={
              type === 'quote'
                ? 'Tulis kalimat yang ingin disimpan...'
                : 'Tulis pemikiran atau ringkasan...'
            }
          />
        </Field>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
          <Field id="note-page" label="Halaman (opsional)">
            <Input
              id="note-page"
              type="number"
              min={1}
              max={99999}
              inputMode="numeric"
              value={pageInput}
              onChange={(e) => setPageInput(e.target.value)}
              placeholder="Contoh: 42"
              className="tabular-nums"
            />
          </Field>

          <label className="h-9 flex items-center gap-2.5 px-3 rounded-[var(--radius-control)] border border-[var(--ink-50)] bg-[var(--card-surface)] cursor-pointer text-[13px] font-semibold text-[var(--ink)]">
            <input
              type="checkbox"
              checked={favorite}
              onChange={(e) => setFavorite(e.target.checked)}
              className="w-4 h-4 accent-[var(--ink)]"
            />
            <span>Favorit</span>
          </label>
        </div>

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
            {saving ? 'Menyimpan...' : 'Simpan'}
          </Button>
        </ModalFooter>
      </form>
    </Modal>
  );
}
