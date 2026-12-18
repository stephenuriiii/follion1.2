# Follion

Follion adalah aplikasi web progresif (PWA) untuk mencatat koleksi buku, progres membaca, catatan, kutipan, dan membaca berkas PDF secara pribadi. Seluruh antarmuka serta data tersimpan langsung di peramban perangkat sehingga tetap berjalan offline tanpa akun atau server.

## Fitur Utama

- Beranda editorial dengan sapaan waktu lokal, ringkasan catatan harian, kartu sedang dibaca, grafik mingguan, target tahunan, dan streak baca.
- Katalog dan detail buku dengan pencarian, filter status (Want to Read, Reading, Paused, Read), pengurutan, dan sampul terkompresi.
- Lampiran berkas PDF per buku (batas 15 MB) dengan sampul otomatis dari halaman pertama dan pengisian total halaman otomatis.
- Pembaca PDF layar penuh di dalam web dengan kontrol zoom, lompat halaman, geser sentuh, tombol panah, serta pencatatan halaman terakhir otomatis.
- Pencatatan progres bacaan (halaman atau persentase) termasuk koreksi mundur dan sinkronisasi satu entri per sesi baca.
- Jurnal membaca berisi catatan dan kutipan dari seluruh buku lengkap dengan filter, favorit, dan salin teks.
- Statistik tahunan, halaman 30 hari terakhir, rekor streak, dan grafik batang 12 minggu.
- Profil lokal, foto profil, cadangan JSON (gabung atau timpa), ekspor Excel (.xlsx), status penyimpanan persisten, dan reset data.

## Teknologi

- React 19, TypeScript (strict), Vite 6, Tailwind CSS v4
- IndexedDB untuk penyimpanan lokal dan Service Worker untuk dukungan offline
- pdfjs-dist (build legacy) untuk pembaca PDF dan ekstraksi sampul halaman pertama
- GSAP 3, Lucide React, dan SheetJS (xlsx) yang dimuat dinamis

## Cara Menjalankan

Prasyarat: Node.js versi 20 atau lebih baru.

```bash
npm install
npm run dev
npm run build
npm run preview
```

## Struktur File

```text
assets/          Ikon sumber aplikasi (icon.png)
public/          Manifest PWA, service worker, ikon, serta cmap dan font PDF.js
scripts/         Skrip pembuat varian ikon PWA
src/             Kode sumber utama aplikasi React
  components/    Layar utama, pembaca PDF, navigasi, modal, dan komponen UI bersama
  db/            Wrapper IndexedDB, migrasi skema, transaksi atomik, dan event store
  utils/         Logika buku, tanggal, streak, gambar, PDF, router, dan PWA
```

## Data dan Privasi

Seluruh data buku, sampul, berkas PDF, status halaman terakhir, log progres, catatan, dan profil disimpan lokal di IndexedDB peramban tanpa dikirim ke server mana pun. Berkas PDF tidak disertakan dalam ekspor JSON maupun Excel agar ukuran cadangan tetap ringkas, jadi simpan berkas PDF asli Anda secara terpisah. Lakukan ekspor cadangan JSON secara berkala melalui menu Profil untuk menjaga keamanan data perangkat.

## Pasang PWA

- Android (Chrome atau Edge): buka Follion melalui HTTPS, lalu tekan tombol Pasang Follion di menu Profil atau pilih Install app dari menu peramban.
- iOS (Safari): buka Follion melalui HTTPS di Safari, ketuk tombol Bagikan, lalu pilih Tambah ke Layar Utama.

## Deploy ke Vercel

1. Unggah proyek ini ke repositori Git (misalnya GitHub).
2. Buka dasbor Vercel, pilih Add New Project, lalu impor repositori tersebut.
3. Pilih preset framework Vite dengan build command `npm run build` dan output directory `dist`.
4. Klik Deploy (aturan rewrite SPA dan header cache aset di `vercel.json` akan diterapkan otomatis).
