/* ==========================================================================
 * setup.gs — Inisialisasi Database (SAFE MIGRATE / NON-DESTRUKTIF)
 * PT. Berjaya Makmur Indonesia — Penilaian Kinerja 2026
 * --------------------------------------------------------------------------
 * Cara pakai: pilih fungsi setupDatabase lalu klik Run (sekali saja).
 * Aturan:
 *  - Sheet belum ada  -> dibuat beserta header.
 *  - Sheet sudah ada  -> HANYA header yang diperbarui (kolom baru ditambah di
 *    ujung kanan). TIDAK ADA clear() / deleteRows() pada data pengguna.
 *  - Data dummy hanya diisi jika sheet masih kosong (hanya header).
 * File ini memakai helper dari code.gs (hashPassword_, hitungNilai_, gradeOf_,
 * bumpDash_), jadi keduanya harus berada di project Apps Script yang sama.
 * ========================================================================== */

var SETUP_SCHEMA = [
  { name: 'Karyawan', headers: ['ID_Karyawan', 'NIK', 'Nama', 'Jabatan', 'Divisi','Tanggal_Masuk', 'Email', 'No_HP', 'Atasan_ID', 'Status', 'Created_At', 'Updated_At', 'Foto_ID'] },
  { name: 'Kriteria', headers: ['ID_Kriteria', 'Kategori', 'Nama_Kriteria', 'Deskripsi', 'Bobot', 'Urutan', 'Status'] },
  { name: 'Periode', headers: ['ID_Periode', 'Nama_Periode', 'Tahun', 'Tgl_Mulai', 'Tgl_Selesai', 'Batas_Pengisian', 'Batas_Approval', 'Status'] },
  { name: 'Users', headers: ['Username', 'Password_Hash', 'Nama', 'Role', 'ID_Karyawan', 'Status', 'Last_Login', 'Foto_ID'] },
  { name: 'Penilaian', headers: ['ID_Penilaian', 'Tanggal', 'ID_Periode', 'ID_Karyawan', 'Nama_Karyawan', 'Divisi', 'Jabatan', 'ID_Penilai', 'Nama_Penilai', 'Skor_JSON', 'Nilai_Akhir', 'Grade', 'Kekuatan', 'Area_Pengembangan', 'Rekomendasi', 'Status', 'Catatan_HR', 'Created_At', 'Updated_At'] },
  { name: 'Kriteria_Rekan', headers: ['ID_Kriteria', 'Nama_Kriteria', 'Deskripsi', 'Urutan', 'Status'] },
  { name: 'Penilaian_Rekan', headers: ['ID_Rekan', 'Tanggal', 'ID_Periode', 'Divisi', 'ID_Penilai', 'Nama_Penilai', 'ID_Dinilai', 'Nama_Dinilai', 'Skor_JSON', 'Nilai', 'Komentar', 'Created_At', 'Updated_At'] },
  { name: 'Log_Aktivitas', headers: ['Timestamp', 'Username', 'Nama', 'Aksi', 'Target', 'Keterangan'] }
];

// Rename header lama -> baru (hanya judul kolom, isi data TIDAK disentuh)
var SETUP_RENAME = { 'Departemen': 'Divisi' };

// ======================= FUNGSI UTAMA =======================
function setupDatabase() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var dummy = setupDummyData_();
  var seeded = {};
  var laporan = [];

  SETUP_SCHEMA.forEach(function (sc) {
    var res = setupSheet_(ss, sc.name, sc.headers);
    var bolehSeed = res.kosong;

    // Penilaian & Log hanya di-seed jika data Karyawan dummy juga baru dibuat (agar referensi ID konsisten)
    if (bolehSeed && ['Penilaian', 'Penilaian_Rekan', 'Log_Aktivitas'].indexOf(sc.name) > -1) bolehSeed = !!seeded.Karyawan;

    if (bolehSeed) {
      var rows = dummy[sc.name] || [];
      if (sc.name === 'Users' && !seeded.Karyawan) {
        rows = rows.map(function (u) { var c = JSON.parse(JSON.stringify(u)); c.ID_Karyawan = ''; return c; });
      }
      setupTulisData_(res.sheet, res.headers, rows);
      seeded[sc.name] = true;
      laporan.push('✔ ' + sc.name + ': dibuat + ' + rows.length + ' data dummy.');
    } else if (res.kosong) {
      laporan.push('✔ ' + sc.name + ': header dibuat (tanpa data dummy).');
    } else {
      laporan.push('• ' + sc.name + ': data sudah ada, hanya header diperbarui (' + res.ditambah + ' kolom baru).');
    }
  });

  // Folder Google Drive untuk foto profil (sekaligus memicu izin akses Drive)
  try {
    var folder = fotoFolder_();
    laporan.push('✔ Folder foto profil siap: ' + folder.getName() + ' (' + folder.getUrl() + ')');
  } catch (e) {
    laporan.push('⚠ Folder foto profil gagal dibuat: ' + e.message);
  }

  SpreadsheetApp.flush();
  try { bumpDash_(); } catch (e) { /* abaikan */ }
  Logger.log(laporan.join('\n'));
  ss.toast('Setup database selesai. Cek Execution log untuk detail.', 'Penilaian Kinerja 2026', 6);
}

// Buat / migrasi 1 sheet secara aman
function setupSheet_(ss, name, headers) {
  var sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);

  var lastRow = sh.getLastRow(), lastCol = sh.getLastColumn();
  var finalHeaders = [], ditambah = 0;

  if (lastRow === 0 || lastCol === 0) {
    finalHeaders = headers.slice();
    ditambah = headers.length;
  } else {
    // Pertahankan urutan header lama, tambahkan header baru di ujung kanan
    finalHeaders = sh.getRange(1, 1, 1, lastCol).getDisplayValues()[0].map(function (h) { return String(h).trim(); });
    while (finalHeaders.length && finalHeaders[finalHeaders.length - 1] === '') finalHeaders.pop();
    // Migrasi nama kolom (contoh: Departemen -> Divisi), data di bawahnya tetap utuh
    Object.keys(SETUP_RENAME).forEach(function (lama) {
      var baru = SETUP_RENAME[lama];
      var i = finalHeaders.indexOf(lama);
      if (i > -1 && finalHeaders.indexOf(baru) === -1 && headers.indexOf(baru) > -1) finalHeaders[i] = baru;
    });
    headers.forEach(function (h) {
      if (finalHeaders.indexOf(h) === -1) { finalHeaders.push(h); ditambah++; }
    });
  }

  if (sh.getMaxColumns() < finalHeaders.length) {
    sh.insertColumnsAfter(sh.getMaxColumns(), finalHeaders.length - sh.getMaxColumns());
  }

  // Update baris header saja (baris 1)
  sh.getRange(1, 1, 1, finalHeaders.length)
    .setValues([finalHeaders])
    .setFontWeight('bold')
    .setBackground('#d1fae5')
    .setFontColor('#065f46')
    .setVerticalAlignment('middle');
  sh.setFrozenRows(1);

  var kosong = sh.getLastRow() <= 1;
  if (kosong) {
    // Sheet kosong: format seluruh kolom data sebagai teks polos agar tanggal/ID tidak berubah format
    sh.getRange(2, 1, Math.max(sh.getMaxRows() - 1, 1), finalHeaders.length).setNumberFormat('@');
  }
  return { sheet: sh, headers: finalHeaders, kosong: kosong, ditambah: ditambah };
}

function setupTulisData_(sh, headers, rows) {
  if (!rows || !rows.length) return;
  var values = rows.map(function (o) {
    return headers.map(function (h) { return (o[h] === undefined || o[h] === null) ? '' : String(o[h]); });
  });
  sh.getRange(2, 1, values.length, headers.length).setNumberFormat('@').setValues(values);
}

// ======================= DATA DUMMY =======================
function setupDummyData_() {
  var created = '05/01/2026 08:00:00';

  // --- Karyawan (16 orang: 5 Kepala Divisi + 11 Anggota Divisi; Mechanical punya 3 anggota) ---
  var KD = 'Kepala Divisi', AD = 'Anggota Divisi';
  var kRaw = [
    ['EMP-0001', 'Budi Santoso', KD, 'Mechanical', '12/03/2015', ''],
    ['EMP-0002', 'Siti Rahmawati', KD, 'Finance', '01/07/2016', ''],
    ['EMP-0003', 'Dewi Lestari', KD, 'Engineering', '15/02/2017', ''],
    ['EMP-0004', 'Andi Pratama', KD, 'Electrical', '20/09/2018', ''],
    ['EMP-0005', 'Rizky Hidayat', KD, 'Warehouse', '03/05/2019', ''],
    ['EMP-0006', 'Rina Wulandari', AD, 'Mechanical', '10/01/2019', 'EMP-0001'],
    ['EMP-0007', 'Agus Setiawan', AD, 'Mechanical', '18/06/2020', 'EMP-0001'],
    ['EMP-0008', 'Maya Sari', AD, 'Finance', '14/08/2020', 'EMP-0002'],
    ['EMP-0009', 'Hendra Gunawan', AD, 'Finance', '21/03/2022', 'EMP-0002'],
    ['EMP-0010', 'Lina Marlina', AD, 'Engineering', '09/09/2021', 'EMP-0003'],
    ['EMP-0011', 'Yoga Saputra', AD, 'Engineering', '11/04/2022', 'EMP-0003'],
    ['EMP-0012', 'Fajar Nugroho', AD, 'Electrical', '02/11/2021', 'EMP-0004'],
    ['EMP-0013', 'Dimas Prakoso', AD, 'Electrical', '17/07/2023', 'EMP-0004'],
    ['EMP-0014', 'Putri Anggraini', AD, 'Warehouse', '05/01/2023', 'EMP-0005'],
    ['EMP-0015', 'Nadia Kusuma', AD, 'Warehouse', '25/10/2023', 'EMP-0005'],
    ['EMP-0016', 'Eko Wibowo', AD, 'Mechanical', '14/02/2024', 'EMP-0001']
  ];
  var karyawan = kRaw.map(function (r, i) {
    var parts = r[1].toLowerCase().split(' ');
    return {
      ID_Karyawan: r[0], NIK: '2026' + ('000' + (i + 1)).slice(-4), Nama: r[1], Jabatan: r[2], Divisi: r[3],
      Tanggal_Masuk: r[4], Email: parts.join('.') + '@berjaya-makmur-indonesia.co.id', No_HP: '0812' + (55500000 + (i + 1) * 1371),
      Atasan_ID: r[5], Status: 'Aktif', Created_At: created, Updated_At: created
    };
  });
  var kMap = {};
  karyawan.forEach(function (k) { kMap[k.ID_Karyawan] = k; });

  // --- Kriteria atasan (total bobot 100%, tanpa "Pencapaian Target") ---
  var kriteria = [
    ['KRT-001', 'Hasil Kerja', 'Kualitas Kerja', 'Ketelitian, kerapian, dan minim kesalahan dalam hasil pekerjaan.', 20],
    ['KRT-002', 'Hasil Kerja', 'Ketepatan Waktu', 'Menyelesaikan pekerjaan sesuai tenggat waktu.', 15],
    ['KRT-003', 'Perilaku Kerja', 'Kedisiplinan', 'Kehadiran, ketepatan jam kerja, dan kepatuhan pada peraturan.', 15],
    ['KRT-004', 'Perilaku Kerja', 'Kerja Sama Tim', 'Kemampuan berkolaborasi dan membantu rekan kerja.', 10],
    ['KRT-005', 'Perilaku Kerja', 'Integritas', 'Kejujuran, tanggung jawab, dan menjaga nama baik perusahaan.', 10],
    ['KRT-006', 'Kompetensi', 'Inisiatif & Inovasi', 'Proaktif memberi ide dan solusi perbaikan.', 10],
    ['KRT-007', 'Kompetensi', 'Komunikasi', 'Menyampaikan informasi dengan jelas, lisan maupun tulisan.', 20]
  ].map(function (r, i) {
    return { ID_Kriteria: r[0], Kategori: r[1], Nama_Kriteria: r[2], Deskripsi: r[3], Bobot: r[4], Urutan: i + 1, Status: 'Aktif' };
  });

  // --- Periode ---
  var periode = [
    { ID_Periode: 'PRD-2026-S1', Nama_Periode: 'Semester 1 2026', Tahun: '2026', Tgl_Mulai: '01/01/2026', Tgl_Selesai: '30/06/2026', Batas_Pengisian: '15/06/2026', Batas_Approval: '25/06/2026', Status: 'Ditutup' },
    { ID_Periode: 'PRD-2026-S2', Nama_Periode: 'Semester 2 2026', Tahun: '2026', Tgl_Mulai: '01/07/2026', Tgl_Selesai: '31/12/2026', Batas_Pengisian: '20/12/2026', Batas_Approval: '28/12/2026', Status: 'Aktif' }
  ];

  // --- Users (password di-hash SHA-256) ---
  var users = [
    ['admin', 'admin123', 'Administrator HR', 'Admin HR', ''],
    ['penilai', 'penilai123', 'Budi Santoso', 'Penilai', 'EMP-0001'],
    ['karyawan', 'karyawan123', 'Rina Wulandari', 'Karyawan', 'EMP-0006']
  ].map(function (u) {
    return { Username: u[0], Password_Hash: hashPassword_(u[0], u[1]), Nama: u[2], Role: u[3], ID_Karyawan: u[4], Status: 'Aktif', Last_Login: '' };
  });

  // --- Penilaian ---
  var pola = [
    [5, 4, 5, 4, 5, 4, 4, 5],
    [4, 4, 4, 5, 4, 4, 3, 4],
    [3, 4, 3, 4, 4, 3, 3, 4],
    [5, 5, 4, 5, 4, 5, 5, 4],
    [4, 3, 4, 3, 4, 4, 3, 3],
    [4, 4, 5, 4, 4, 5, 4, 4],
    [3, 3, 3, 4, 3, 3, 3, 3],
    [5, 4, 4, 5, 5, 4, 4, 5]
  ];
  var teks = {
    A: ['Kinerja sangat konsisten, menjadi teladan tim, dan sering melampaui target.', 'Siap dipersiapkan untuk peran kepemimpinan yang lebih luas.', 'Promosi'],
    B: ['Hasil kerja rapi dan dapat diandalkan, komunikasi dengan tim baik.', 'Tingkatkan inisiatif dalam memberikan ide perbaikan proses.', 'Kenaikan Gaji'],
    C: ['Cukup memahami tugas pokok dan mau belajar.', 'Perlu meningkatkan ketepatan waktu dan pencapaian target.', 'Pelatihan'],
    D: ['Memiliki kemauan untuk berubah.', 'Perlu pembinaan intensif terkait kedisiplinan dan kualitas kerja.', 'Pembinaan'],
    E: ['-', 'Perlu program perbaikan kinerja (PIP) dengan pendampingan atasan.', 'Pembinaan']
  };
  var counter = {};
  function buatPenilaian(idx, idKar, idPeriode, status, tgl, updated, catatan) {
    var k = kMap[idKar], atasan = kMap[k.Atasan_ID];
    var skor = {};
    kriteria.forEach(function (kr, j) { skor[kr.ID_Kriteria] = pola[idx % pola.length][j]; });
    var nilai = hitungNilai_(skor, kriteria);
    var g = gradeOf_(nilai);
    var tglKey = tgl.substr(6, 4) + tgl.substr(3, 2) + tgl.substr(0, 2);
    counter[tglKey] = (counter[tglKey] || 0) + 1;
    return {
      ID_Penilaian: 'PNL-' + tglKey + '-' + ('000' + counter[tglKey]).slice(-4),
      Tanggal: tgl, ID_Periode: idPeriode, ID_Karyawan: k.ID_Karyawan, Nama_Karyawan: k.Nama,
      Divisi: k.Divisi, Jabatan: k.Jabatan, ID_Penilai: atasan.ID_Karyawan, Nama_Penilai: atasan.Nama,
      Skor_JSON: JSON.stringify(skor), Nilai_Akhir: nilai.toFixed(2), Grade: g,
      Kekuatan: teks[g][0], Area_Pengembangan: teks[g][1], Rekomendasi: teks[g][2],
      Status: status, Catatan_HR: catatan || '', Created_At: tgl, Updated_At: updated || tgl
    };
  }

  var penilaian = [];
  // Semester 1 — semua sudah Selesai (sebagai pembanding tren)
  ['EMP-0006', 'EMP-0007', 'EMP-0008', 'EMP-0009', 'EMP-0010', 'EMP-0011', 'EMP-0012', 'EMP-0013'].forEach(function (id, i) {
    var tgl = (i < 4 ? '10' : '11') + '/06/2026 0' + (8 + (i % 2)) + ':' + (10 + i * 5) + ':00';
    penilaian.push(buatPenilaian(i + 2, id, 'PRD-2026-S1', 'Selesai', tgl, '20/06/2026 10:00:00'));
  });
  // Semester 2 — status bervariasi
  penilaian.push(buatPenilaian(0, 'EMP-0006', 'PRD-2026-S2', 'Selesai', '08/12/2026 09:12:00', '14/12/2026 10:00:00'));
  penilaian.push(buatPenilaian(3, 'EMP-0008', 'PRD-2026-S2', 'Selesai', '08/12/2026 10:40:00', '13/12/2026 15:20:00'));
  penilaian.push(buatPenilaian(5, 'EMP-0010', 'PRD-2026-S2', 'Selesai', '12/12/2026 08:30:00', '15/12/2026 11:00:00'));
  penilaian.push(buatPenilaian(2, 'EMP-0007', 'PRD-2026-S2', 'Revisi', '15/12/2026 13:20:00', '16/12/2026 09:30:00', 'Mohon lengkapi uraian area pengembangan dan sesuaikan skor ketepatan waktu dengan data absensi.'));
  penilaian.push(buatPenilaian(1, 'EMP-0014', 'PRD-2026-S2', 'Diajukan', '15/12/2026 10:05:00'));
  penilaian.push(buatPenilaian(4, 'EMP-0009', 'PRD-2026-S2', 'Diajukan', '16/12/2026 14:05:00'));
  penilaian.push(buatPenilaian(7, 'EMP-0012', 'PRD-2026-S2', 'Diajukan', '17/12/2026 09:45:00'));
  penilaian.push(buatPenilaian(6, 'EMP-0011', 'PRD-2026-S2', 'Draft', '17/12/2026 11:15:00'));
  penilaian.push(buatPenilaian(5, 'EMP-0013', 'PRD-2026-S2', 'Draft', '17/12/2026 15:50:00'));

  // --- Log Aktivitas ---
  var log = [
    ['14/12/2026 10:00:00', 'admin', 'Administrator HR', 'menyetujui penilaian', 'Rina Wulandari', 'Semester 2 2026'],
    ['15/12/2026 13:20:00', 'penilai', 'Budi Santoso', 'mengajukan penilaian', 'Agus Setiawan', 'Semester 2 2026'],
    ['16/12/2026 09:30:00', 'admin', 'Administrator HR', 'mengembalikan penilaian untuk revisi', 'Agus Setiawan', 'Mohon lengkapi uraian area pengembangan'],
    ['16/12/2026 14:05:00', '-', 'Siti Rahmawati', 'mengajukan penilaian', 'Hendra Gunawan', 'Semester 2 2026'],
    ['17/12/2026 15:50:00', '-', 'Andi Pratama', 'menyimpan draft penilaian', 'Dimas Prakoso', 'Semester 2 2026']
  ].map(function (r) {
    return { Timestamp: r[0], Username: r[1], Nama: r[2], Aksi: r[3], Target: r[4], Keterangan: r[5] };
  });

  // --- Kriteria Penilaian Rekan (tanpa bobot, nilai = rata-rata) ---
  var kriteriaRekan = [
    ['KRP-001', 'Kerja Sama', 'Mau bekerja sama dan berkontribusi dalam pekerjaan tim.'],
    ['KRP-002', 'Komunikasi', 'Menyampaikan informasi dengan jelas dan mudah dihubungi.'],
    ['KRP-003', 'Tanggung Jawab', 'Menyelesaikan bagian pekerjaannya dan tidak melempar tugas.'],
    ['KRP-004', 'Kesediaan Membantu', 'Ringan tangan membantu rekan yang kesulitan.'],
    ['KRP-005', 'Sikap & Etika', 'Sopan, menghargai rekan, dan menjaga suasana kerja positif.']
  ].map(function (r, i) {
    return { ID_Kriteria: r[0], Nama_Kriteria: r[1], Deskripsi: r[2], Urutan: i + 1, Status: 'Aktif' };
  });

  // --- Penilaian Rekan (Semester 2, sesama Anggota Divisi) ---
  var polaRekan = [[5, 4, 5, 5, 4], [4, 4, 3, 4, 5], [4, 5, 4, 4, 4], [3, 4, 4, 3, 4], [5, 5, 4, 5, 5], [4, 3, 4, 4, 4], [4, 4, 5, 4, 4]];
  var komentarRekan = [
    'Sangat membantu saat ada pekerjaan mendesak, komunikasinya enak.',
    'Kerjanya rapi, tapi kadang perlu lebih cepat merespons pesan.',
    'Rekan yang bisa diandalkan dan selalu siap membantu.',
    'Perlu lebih aktif berbagi informasi progres pekerjaan ke tim.',
    'Sikapnya positif dan membuat suasana kerja nyaman.',
    '',
    'Tanggung jawabnya tinggi, pekerjaan selalu selesai tepat waktu.',
    'Senior yang sabar mengajari, sangat membantu saya beradaptasi.'
  ];
  // Hasil yang diharapkan (batas minimal 2 penilai):
  //  - Rina dinilai Agus + Eko -> nilai rekan TERBUKA; Agus baru 1 penilai -> TERSEMBUNYI.
  //  - Partisipasi: Mechanical Berjalan, Finance & Engineering Lengkap, Electrical Berjalan, Warehouse Belum Mulai.
  var pasangan = [
    ['EMP-0006', 'EMP-0007', '09/12/2026 10:15:00'], ['EMP-0007', 'EMP-0006', '09/12/2026 13:40:00'],
    ['EMP-0008', 'EMP-0009', '10/12/2026 09:05:00'], ['EMP-0009', 'EMP-0008', '11/12/2026 14:20:00'],
    ['EMP-0010', 'EMP-0011', '14/12/2026 08:50:00'], ['EMP-0011', 'EMP-0010', '15/12/2026 16:10:00'],
    ['EMP-0012', 'EMP-0013', '16/12/2026 11:30:00'],
    ['EMP-0016', 'EMP-0006', '17/12/2026 10:20:00']
  ];
  var cRekan = {};
  var penilaianRekan = pasangan.map(function (ps, i) {
    var a = kMap[ps[0]], b = kMap[ps[1]], tgl = ps[2];
    var skor = {}, tot = 0;
    kriteriaRekan.forEach(function (kr, j) { var v = polaRekan[i % polaRekan.length][j]; skor[kr.ID_Kriteria] = v; tot += v; });
    var key = tgl.substr(6, 4) + tgl.substr(3, 2) + tgl.substr(0, 2);
    cRekan[key] = (cRekan[key] || 0) + 1;
    return {
      ID_Rekan: 'PEER-' + key + '-' + ('000' + cRekan[key]).slice(-4), Tanggal: tgl, ID_Periode: 'PRD-2026-S2', Divisi: a.Divisi,
      ID_Penilai: a.ID_Karyawan, Nama_Penilai: a.Nama, ID_Dinilai: b.ID_Karyawan, Nama_Dinilai: b.Nama,
      Skor_JSON: JSON.stringify(skor), Nilai: (tot / kriteriaRekan.length / 5 * 100).toFixed(2), Komentar: komentarRekan[i] || '',
      Created_At: tgl, Updated_At: tgl
    };
  });

  return { Karyawan: karyawan, Kriteria: kriteria, Periode: periode, Users: users, Penilaian: penilaian, Kriteria_Rekan: kriteriaRekan, Penilaian_Rekan: penilaianRekan, Log_Aktivitas: log };
}
