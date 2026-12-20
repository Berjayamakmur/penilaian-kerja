# PRD — Sistem Penilaian Kinerja 2026 (PT. Berjaya Makmur Indonesia)

> Dokumen ini dibuat otomatis dari hasil pemetaan kode eksisting (*Reverse-PRD*).
> Kode sumber lama tidak diubah selama proses pemetaan ini.

---

## ZONA ATAS: SPESIFIKASI KEBUTUHAN PRODUK (BLUEPRINT)

### 1. Nama Projek & Problem Statement
- **Nama Aplikasi:** Penilaian Kinerja 2026 – PT. Berjaya Makmur Indonesia
- **Masalah yang Diselesaikan:** Mendigitalisasi proses penilaian kinerja karyawan (atasan ke anggota divisi) dan penilaian rekan sejawat (*peer review*) per periode semester, lengkap dengan alur pengajuan, revisi, persetujuan (approval) HR, rekap laporan, cetak A4, dan upload foto profil.

### 2. Peran Pengguna
| Peran | Hak Akses Utama |
|---|---|
| **Admin HR** | Akses penuh: kelola karyawan, kriteria atasan & rekan, periode, user/password, approval/revisi penilaian, rekap & partisipasi penilaian rekan (semua divisi), laporan & export. |
| **Penilai (Kepala Divisi)** | Menilai anggota divisinya (Draft / Ajukan / Perbaiki Revisi), melihat rekap & partisipasi rekan di divisinya, melihat dashboard & laporan terbatas sesuai cakupan. |
| **Karyawan (Anggota Divisi)** | Melihat penilaian diri sendiri (*Penilaian Saya*), melakukan penilaian rekan sejawat (*Peer Review*) sesama anggota satu divisi, ubah foto profil & password. |

### 3. Arsitektur & Lingkungan Kerja
- **Arsitektur:** Monolith ringan (`code.gs`, `setup.gs`, `index.html`, aset `logo.jpg`).
- **Backend:** Google Apps Script Web App (`doGet` untuk HTML langsung & `doPost` JSON API untuk frontend eksternal seperti Vercel/GitHub Pages).
- **Database:** Google Sheets (8 tab).
- **Storage Media:** Google Drive (folder `Foto Profil – PT Berjaya Makmur Indonesia`, batas 1,5 MB setelah kompresi di browser).
- **Frontend:** Single-file `index.html` (~2.898 baris) dengan `Plus Jakarta Sans`, ikon `Lucide v0.344.0`, desain responsif mobile & desktop, tema hijau Emerald/Mint bersih.

### 4. Alur Kerja Aplikasi
1. Pengguna login menggunakan username & password (hash SHA-256 + salt, sesi token 6 jam).
2. `getInitData` memuat profil, daftar periode, kriteria, dan notifikasi.
3. **Penilaian Atasan:** Penilai memilih periode & bawahan → mengisi skor per kriteria (skala 1–5) → simpan Draft atau Ajukan → Admin HR memeriksa di menu Approval → Selesai atau kembalikan untuk Revisi dengan catatan HR.
4. **Penilaian Rekan:** Anggota divisi menilai sesama anggota satu divisi → nilai rekan baru ditampilkan jika jumlah penilai ≥ `MIN_PEER` (2), kecuali bagi Admin HR.
5. **Laporan & Rekap:** Filter per periode/divisi/status, export data (`getLaporanExport`), dan tampilan cetak A4.

### 5. Desain Basis Data (Google Sheets)
1. `Karyawan` — `ID_Karyawan`, `NIK`, `Nama`, `Jabatan`, `Divisi`, `Tanggal_Masuk`, `Email`, `No_HP`, `Atasan_ID`, `Status`, `Created_At`, `Updated_At`, `Foto_ID`
2. `Kriteria` — `ID_Kriteria`, `Kategori`, `Nama_Kriteria`, `Deskripsi`, `Bobot`, `Urutan`, `Status`
3. `Periode` — `ID_Periode`, `Nama_Periode`, `Tahun`, `Tgl_Mulai`, `Tgl_Selesai`, `Batas_Pengisian`, `Batas_Approval`, `Status`
4. `Users` — `Username`, `Password_Hash`, `Nama`, `Role`, `ID_Karyawan`, `Status`, `Last_Login`, `Foto_ID`
5. `Penilaian` — `ID_Penilaian`, `Tanggal`, `ID_Periode`, `ID_Karyawan`, `Nama_Karyawan`, `Divisi`, `Jabatan`, `ID_Penilai`, `Nama_Penilai`, `Skor_JSON`, `Nilai_Akhir`, `Grade`, `Kekuatan`, `Area_Pengembangan`, `Rekomendasi`, `Status`, `Catatan_HR`, `Created_At`, `Updated_At`
6. `Kriteria_Rekan` — `ID_Kriteria`, `Nama_Kriteria`, `Deskripsi`, `Urutan`, `Status`
7. `Penilaian_Rekan` — `ID_Rekan`, `Tanggal`, `ID_Periode`, `Divisi`, `ID_Penilai`, `Nama_Penilai`, `ID_Dinilai`, `Nama_Dinilai`, `Skor_JSON`, `Nilai`, `Komentar`, `Created_At`, `Updated_At`
8. `Log_Aktivitas` — `Timestamp`, `Username`, `Nama`, `Aksi`, `Target`, `Keterangan`

### 6. Aturan Validasi & Logika Khusus
- Divisi baku: `Mechanical`, `Electrical`, `Warehouse`, `Engineering`, `Finance`.
- Jabatan baku: `Kepala Divisi` (unik per divisi), `Anggota Divisi`.
- Nilai akhir atasan: `Σ(skor × bobot) / 5` (skala 0–100).
- Grade: `A` (≥90), `B` (≥80), `C` (≥70), `D` (≥60), `E` (<60).
- Rekomendasi: `Promosi`, `Kenaikan Gaji`, `Pelatihan`, `Pembinaan`, `Tetap`.
- Penilaian rekan: rata-rata dari skala 1–5 dikonversi ke 0–100; anonimitas terlindungi dengan ambang minimal `MIN_PEER = 2`.
- `setupDatabase()` bersifat non-destruktif (*safe migrate*), kolom baru ditambahkan di ujung kanan, migrasi rename `Departemen` → `Divisi`.
- Penomoran otomatis: master (`EMP-XXXX`, `KRT-XXX`), transaksi harian (`PNL-yyyyMMdd-XXXX`, `PEER-yyyyMMdd-XXXX`).

### 7. Rencana Antarmuka (Halaman Aktif di `index.html`)
1. `login` — Halaman masuk
2. `page-dashboard` — Ringkasan metrik, grafik, aktivitas terbaru
3. `page-karyawan` — Data master karyawan & foto profil
4. `page-kriteria` — Kriteria penilaian atasan & rekan
5. `page-penilaian` — Daftar bawahan & form penilaian atasan
6. `page-approval` — Antrean persetujuan & revisi HR
7. `page-laporan` — Laporan penilaian, export & cetak A4
8. `page-rekan` — Form & daftar penilaian rekan sejawat
9. `page-rekap` — Rekap & partisipasi penilaian rekan
10. `page-saya` — Hasil penilaian saya
11. `page-pengaturan` — Periode, user/role, ganti password

### 8. Kriteria Pengujian
- [ ] `setupDatabase()` berjalan sukses tanpa menghapus data eksisting.
- [ ] Login berfungsi untuk peran Admin HR, Penilai, dan Karyawan.
- [ ] Alur Draft → Diajukan → Revisi → Selesai berjalan konsisten.
- [ ] Nilai rekan tersembunyi bila jumlah penilai < 2 (bagi non-Admin).
- [ ] Frontend eksternal (GitHub Pages / Vercel) terhubung ke `GAS_API_URL` melalui `doPost`.
- [ ] Upload & tampil foto profil Google Drive berfungsi normal.

---

## ZONA BAWAH: MASTER CONTEXT & LOGIKA SISTEM TERKINI (LIVING CONTEXT)

- **Status Arsitektur & Lingkungan Aktif:**
  - Google Apps Script Web App (`code.gs` 1.705 baris, `setup.gs` 304 baris) + Google Sheets + Google Drive.
  - Frontend `index.html` (2.898 baris) mendukung 3 mode pemanggilan backend: `google.script.run` (GAS iframe), `fetch` `POST` `text/plain` ke `GAS_API_URL` (hosting eksternal Vercel/GitHub Pages), dan mode preview fallback.
  - Endpoint `GAS_API_URL` aktif di `index.html:1010`.
- **Skema Database Aktif:** 8 sheet sesuai Bagian 5 di atas.
- **Logika Bisnis Berlaku:**
  - Autentikasi SHA-256 + `APP.SALT`, sesi token `SESSION_TTL = 21600` detik (6 jam), cache dashboard `DASH_TTL = 300` detik (5 menit).
  - Timezone resmi: `Asia/Jakarta` (`dd/MM/yyyy HH:mm:ss`).
  - Semua pembacaan sheet memakai `getDisplayValues()` dan penulisan diakhiri `SpreadsheetApp.flush()`.
- **Catatan Audit Teknis (Belum Diubah / Opsional):**
  - 3 nama sheet memakai karakter underscore (`Log_Aktivitas`, `Kriteria_Rekan`, `Penilaian_Rekan`).
  - `readTable_()` memakai pemetaan berbasis teks header (bukan indeks kolom angka).
  - `APP.SALT` tersimpan di `code.gs` dan password akun dummy tercantum di `setup.gs` — penting diperhatikan sebelum memilih visibilitas repositori GitHub (Private vs Public).
  - Ditemukan `.git` tidak disengaja di folder root user (`C:\Users\Raqila\.git`) yang mengarah ke `https://github.com/Berjayamakmur/arisan-berjaya.git`.
- **Log Pembaruan Resmi:**
  - `2026-12-20` — Inisialisasi `ZettBOT.md`, Reverse-PRD (`prd.md`), dan draf rencana deploy GitHub (`revisi.md`). Tidak ada berkas kode lama yang diubah.
