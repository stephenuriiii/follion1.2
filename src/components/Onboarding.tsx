import { useEffect, useRef, useState, type FormEvent } from 'react';
import gsap from 'gsap';
import { Check } from 'lucide-react';
import type { UserAvatar, UserProfile, UserPurpose } from '../types';
import { saveAvatar, saveProfile, setSetting } from '../db/indexedDB';
import { today } from '../utils/dateHelpers';
import { hydrateProfileStore } from '../utils/profileStore';
import { requestPersistentStorage } from '../utils/pwa';
import { navigate } from '../utils/router';
import { AvatarPicker } from './AvatarPicker';
import { Field, Input } from './FormFields';
import { Button } from './UI';

interface OnboardingProps {
  onComplete: (profile: UserProfile) => void;
}

const PURPOSE_OPTIONS: ReadonlyArray<{ value: UserPurpose; label: string }> = [
  { value: 'daily_log', label: 'Mencatat bacaan harian' },
  { value: 'yearly_goal', label: 'Mengejar target tahunan' },
  { value: 'study_research', label: 'Bahan belajar atau riset' },
  { value: 'collection', label: 'Sekadar koleksi pribadi' },
];

export function Onboarding({ onComplete }: OnboardingProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [name, setName] = useState('');
  const [purpose, setPurpose] = useState<UserPurpose>('daily_log');
  const [avatarBlob, setAvatarBlob] = useState<Blob | null>(null);
  const [avatarPreviewUrl, setAvatarPreviewUrl] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (avatarPreviewUrl) {
        URL.revokeObjectURL(avatarPreviewUrl);
      }
    };
  }, [avatarPreviewUrl]);

  function replaceAvatarPreview(nextBlob: Blob | null) {
    setAvatarBlob(nextBlob);
    setAvatarPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return nextBlob ? URL.createObjectURL(nextBlob) : null;
    });
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setErrorMsg('Nama panggilan wajib diisi sebelum masuk.');
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);

    const profile: UserProfile = {
      name: trimmed,
      purpose,
      createdAt: today(),
      onboarded: true,
    };

    try {
      await saveProfile(profile);
      let savedAvatar: UserAvatar | null = null;
      if (avatarBlob) {
        savedAvatar = {
          blob: avatarBlob,
          updatedAt: new Date().toISOString(),
        };
        await saveAvatar(savedAvatar);
      }
      const persisted = await requestPersistentStorage();
      await setSetting('storagePersisted', persisted);
      await import('./DashboardScreen');

      const finish = () => {
        hydrateProfileStore(profile, savedAvatar);
        navigate('/');
        onComplete(profile);
      };

      const el = containerRef.current;
      const reduceMotion = window.matchMedia(
        '(prefers-reduced-motion: reduce)'
      ).matches;

      if (el && !reduceMotion) {
        gsap.to(el, {
          opacity: 0,
          duration: 0.2,
          ease: 'power2.out',
          onComplete: finish,
        });
      } else {
        finish();
      }
    } catch (err) {
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Gagal menyimpan profil ke penyimpanan lokal.';
      setErrorMsg(message);
      setSubmitting(false);
    }
  }

  return (
    <main className="min-h-dvh bg-[var(--cream)] px-[var(--page-x)] pt-[calc(24px+env(safe-area-inset-top,0px))] pb-[calc(24px+env(safe-area-inset-bottom,0px))] flex flex-col justify-center">
      <div ref={containerRef} className="w-full max-w-[400px] mx-auto">
        <header>
          <h1 className="page-title">
            Selamat datang di Follion
          </h1>
          <p className="text-xs text-[var(--ink-70)] m-0 mt-1.5 leading-relaxed">
            Catatan bacaan pribadi yang tersimpan langsung di perangkat ini.
          </p>
        </header>

        <form onSubmit={handleSubmit} noValidate className="mt-5">
          <div className="form-stack">
            <div>
              <span className="block text-xs font-semibold text-[var(--ink)] mb-1.5">
                Foto profil (opsional)
              </span>
              <AvatarPicker
                name={name}
                avatarUrl={avatarPreviewUrl}
                size={56}
                busy={submitting}
                onSelectBlob={(blob) => replaceAvatarPreview(blob)}
                onRemove={() => replaceAvatarPreview(null)}
              />
            </div>

            <Field
              id="onboarding-name"
              label="Nama panggilan"
            >
              <Input
                id="onboarding-name"
                type="text"
                placeholder="Contoh: Diana"
                maxLength={40}
                required
                autoFocus
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  if (errorMsg) setErrorMsg(null);
                }}
                disabled={submitting}
              />
            </Field>

            <div>
              <span
                id="onboarding-purpose-label"
                className="block text-xs font-semibold text-[var(--ink)] mb-1"
              >
                Tujuan utama memakai aplikasi
              </span>

              <div
                role="radiogroup"
                aria-labelledby="onboarding-purpose-label"
                className="space-y-2"
              >
                {PURPOSE_OPTIONS.map((option) => {
                  const selected = purpose === option.value;
                  return (
                    <label
                      key={option.value}
                      className={`flex items-center justify-between gap-3 min-h-[38px] px-3 py-2 rounded-[var(--radius-control)] border cursor-pointer transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-[var(--ink)] has-[:focus-visible]:outline-offset-2 ${
                        selected
                          ? 'border-[var(--ink)] bg-[var(--beige)] font-semibold'
                          : 'border-[var(--beige)] bg-[var(--card-surface)] hover:bg-[var(--beige)]/50'
                      }`}
                    >
                      <input
                        type="radio"
                        name="purpose"
                        value={option.value}
                        checked={selected}
                        onChange={() => setPurpose(option.value)}
                        disabled={submitting}
                        className="sr-only"
                      />
                      <span className="text-[13px] text-[var(--ink)]">
                        {option.label}
                      </span>
                      {selected ? (
                        <Check
                          size={15}
                          strokeWidth={2.5}
                          className="text-[var(--ink)] shrink-0"
                          aria-hidden="true"
                        />
                      ) : null}
                    </label>
                  );
                })}
              </div>
            </div>
          </div>

          {errorMsg ? (
            <p
              role="alert"
              className="alert-banner-terracotta mt-3 m-0 font-semibold"
            >
              {errorMsg}
            </p>
          ) : null}

          <Button
            type="submit"
            disabled={submitting}
            fullWidth
            className="form-actions"
          >
            {submitting ? 'Menyimpan...' : 'Masuk ke Follion'}
          </Button>

          <p className="text-xs text-[var(--ink-70)] m-0 mt-3 text-center leading-relaxed">
            Seluruh data disimpan lokal di perangkat ini tanpa akun atau server.
          </p>
        </form>
      </div>
    </main>
  );
}
