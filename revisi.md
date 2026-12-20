# Rencana Implementasi: Deploy Projek ke GitHub

> Status: **Menunggu konfirmasi & lampu hijau pengguna ("OKE TERAPKAN")**
> Prinsip: Tidak mengubah `code.gs`, `setup.gs`, `index.html`, atau `logo.jpg`.

---

## 1. Temuan & Risiko Saat Ini

1. **Repository Git induk salah lokasi (`C:\Users\Raqila\.git`):**
   - Saat dicek, perintah `git status` dari folder `Penilaian` membaca `.git` di `C:\Users\Raqila\` yang terhubung ke remote `https://github.com/Berjayamakmur/arisan-berjaya.git`.
   - **Dampak jika langsung push:** Berisiko mendorong file pribadi dari folder `C:\Users\Raqila\` atau menimpa repo `arisan-berjaya`.
   - **Solusi:** Wajib jalankan `git init` khusus di dalam `c:\Users\Raqila\Project App\Penilaian` agar riwayat Git terisolasi rapi hanya untuk projek ini. (Kita tidak menyentuh `C:\Users\Raqila\.git`.)

2. **GitHub CLI (`gh`) belum terpasang:**
   - Pembuatan repository baru di GitHub tidak bisa dilakukan otomatis dari terminal tanpa `gh`.
   - **Solusi:** Buat repository kosong baru di `github.com/new` terlebih dahulu, lalu berikan URL repository-nya (contoh: `https://github.com/Berjayamakmur/penilaian-kinerja.git`).

3. **Keamanan Data & Pilihan Public vs Private:**
   - `code.gs` memuat `APP.SALT` (`BMI-APPRAISAL-2026`) dan `setup.gs` memuat password akun dummy (`admin123`, `penilai123`, `karyawan123`).
   - `index.html` memuat URL Web App Apps Script (`GAS_API_URL`).
   - **Rekomendasi:**
     - **Opsi A (Paling Aman — Backup & Vercel):** Gunakan repo **Private**, push semua file projek (`code.gs`, `setup.gs`, `index.html`, `logo.jpg`, `prd.md`, `revisi.md`, `ZettBOT.md`, `.gitignore`). Untuk hosting web, sambungkan repo Private tersebut ke **Vercel** (gratis).
     - **Opsi B (GitHub Pages Gratis):** Repo harus **Public** (batasan paket gratis GitHub Pages). Jika memilih opsi ini, **disarankan hanya mem-push `index.html` (+ `logo.jpg` jika perlu) dan menyingkirkan `code.gs` & `setup.gs` lewat `.gitignore`** agar kode backend & password default tidak terbuka ke publik.

4. **File lokal yang perlu diabaikan:**
   - Folder `.claude/` berisi pengaturan lokal IDE dan tidak perlu ikut diunggah ke GitHub.

---

## 2. File yang Akan Dibuat / Dikonfigurasi

- **Baru:** `.gitignore` (minimal mengabaikan `.claude/` dan file sementara OS; jika Opsi B juga mengabaikan `code.gs`, `setup.gs`).
- **Baru (opsional):** `README.md` ringkas berisi nama projek, arsitektur, dan cara setup/deploy.
- **Baru:** `.git/` lokal di dalam `c:\Users\Raqila\Project App\Penilaian` (branch `main`).
- **Tidak diubah:** `code.gs`, `setup.gs`, `index.html`, `logo.jpg`.

---

## 3. Langkah Eksekusi (Setelah Disetujui)

1. Membuat `.gitignore` sesuai opsi yang dipilih (Opsi A atau Opsi B) dan `README.md` ringkas.
2. Menjalankan `git init -b main` di dalam `c:\Users\Raqila\Project App\Penilaian`.
3. Memverifikasi `git status` hanya berisi file projek `Penilaian` (tidak ada file dari `C:\Users\Raqila`).
4. Melakukan `git add .` dan `git commit -m "Initial commit: Penilaian Kinerja 2026"`.
5. Menghubungkan remote: `git remote add origin <URL_REPO_GITHUB>`.
6. Melakukan `git push -u origin main` (autentikasi otomatis via Git Credential Manager / login browser jika diminta).
7. (Jika Opsi B / GitHub Pages): memandu pengaktifan **Settings → Pages → Branch: main / root**.
8. Setelah sukses, membersihkan `revisi.md` dan mencatat status deploy ke zona bawah `prd.md`.
