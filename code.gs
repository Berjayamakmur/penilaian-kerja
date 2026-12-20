/* ==========================================================================
 * code.gs — Backend Web App Penilaian Kinerja Karyawan 2026
 * PT. Berjaya Makmur Indonesia
 * --------------------------------------------------------------------------
 * Semua fungsi publik (dipanggil dari frontend) mengembalikan format seragam:
 *   { success: Boolean, message: String, data: Any }
 * Semua pembacaan data memakai getDisplayValues() agar tanggal/jam = String.
 * Semua fungsi yang mengubah data diakhiri SpreadsheetApp.flush().
 * ========================================================================== */

// ======================= KONFIGURASI =======================
var APP = {
  TZ: 'Asia/Jakarta',
  NAMA_PT: 'PT. Berjaya Makmur Indonesia',
  JUDUL: 'Penilaian Kinerja 2026',
  SESSION_TTL: 21600,   // masa aktif sesi: 6 jam
  DASH_TTL: 300,        // cache dashboard: 5 menit
  SALT: 'BMI-APPRAISAL-2026',
  ROLE_ADMIN: 'Admin HR',
  ROLE_PENILAI: 'Penilai',
  ROLE_KARYAWAN: 'Karyawan',
  MAX_LIMIT: 100,
  MAX_EXPORT: 5000,
  MIN_PEER: 2,          // minimal jumlah penilai rekan sebelum nilai rekan ditampilkan (kecuali Admin HR)
  FOTO_FOLDER: 'Foto Profil – PT Berjaya Makmur Indonesia',
  FOTO_MAX_BYTES: 1572864 // batas ukuran foto setelah dikompres browser: 1,5 MB
};

var SH = {
  KARYAWAN: 'Karyawan',
  KRITERIA: 'Kriteria',
  PERIODE: 'Periode',
  PENILAIAN: 'Penilaian',
  USERS: 'Users',
  LOG: 'Log_Aktivitas',
  KRITERIA_REKAN: 'Kriteria_Rekan',
  PENILAIAN_REKAN: 'Penilaian_Rekan'
};

var GRADE_LABEL = { A: 'Sangat Baik', B: 'Baik', C: 'Cukup', D: 'Kurang', E: 'Sangat Kurang' };
var REKOMENDASI = ['Promosi', 'Kenaikan Gaji', 'Pelatihan', 'Pembinaan', 'Tetap'];
// Master struktur organisasi (ubah di sini jika ada divisi/jabatan baru)
var DIVISI = ['Mechanical', 'Electrical', 'Warehouse', 'Engineering', 'Finance'];
var JABATAN = ['Kepala Divisi', 'Anggota Divisi'];
var JAB_KEPALA = 'Kepala Divisi';
var JAB_ANGGOTA = 'Anggota Divisi';
var STATUS_PENILAIAN = ['Draft', 'Diajukan', 'Revisi', 'Selesai'];

// ======================= ENTRY POINT =======================
function doGet(e) {
  return HtmlService.createTemplateFromFile('index')
    .evaluate()
    .setTitle(APP.JUDUL + ' – ' + APP.NAMA_PT)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, maximum-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

// API JSON untuk frontend yang di-host di luar Apps Script (mis. Vercel).
// Body (text/plain): {"fn":"namaFungsi","args":[...]} -> balasan JSON {success,message,data}
var API_FUNCS_ = {
  login: login, logout: logout, changePassword: changePassword, getInitData: getInitData,
  getDashboardData: getDashboardData, getKaryawanList: getKaryawanList, getKaryawanLookup: getKaryawanLookup,
  saveKaryawan: saveKaryawan, setKaryawanStatus: setKaryawanStatus, getKriteria: getKriteria,
  saveKriteria: saveKriteria, setKriteriaStatus: setKriteriaStatus, savePeriode: savePeriode,
  getUserList: getUserList, saveUser: saveUser, resetPassword: resetPassword, getBawahan: getBawahan,
  getPenilaianList: getPenilaianList, getLaporanExport: getLaporanExport, getPenilaianDetail: getPenilaianDetail,
  savePenilaian: savePenilaian, approvePenilaian: approvePenilaian, revisiPenilaian: revisiPenilaian,
  saveKriteriaRekan: saveKriteriaRekan, setKriteriaRekanStatus: setKriteriaRekanStatus, getRekanList: getRekanList,
  getRekanDetail: getRekanDetail, saveRekan: saveRekan, getRekapRekan: getRekapRekan, getRekanSummary: getRekanSummary,
  getPartisipasiRekan: getPartisipasiRekan, getPartisipasiDetail: getPartisipasiDetail,
  uploadFoto: uploadFoto, hapusFoto: hapusFoto
};

function doPost(e) {
  var out;
  try {
    var body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var fn = String(body.fn || '');
    if (!Object.prototype.hasOwnProperty.call(API_FUNCS_, fn)) throw new Error('Fungsi tidak dikenal: ' + fn);
    var args = Array.isArray(body.args) ? body.args : [];
    out = API_FUNCS_[fn].apply(null, args);
  } catch (ex) {
    out = err_(ex);
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

// Dipakai jika nanti UI dipecah modular: <?!= include('css'); ?>
function include(namaFile) {
  return HtmlService.createHtmlOutputFromFile(namaFile).getContent();
}

// ======================= HELPER UMUM =======================
function ok_(data, message) {
  return { success: true, message: message || 'OK', data: (data === undefined ? null : data) };
}

function err_(e) {
  var msg = (e && e.message) ? e.message : String(e);
  console.error(msg);
  return { success: false, message: msg, data: null };
}

function now_() { return Utilities.formatDate(new Date(), APP.TZ, 'dd/MM/yyyy HH:mm:ss'); }
function ymd_() { return Utilities.formatDate(new Date(), APP.TZ, 'yyyyMMdd'); }
function str_(v) { return (v === undefined || v === null) ? '' : String(v).trim(); }
function num_(v) {
  var n = parseFloat(String(v === undefined || v === null ? '' : v).replace(',', '.'));
  return isNaN(n) ? 0 : n;
}
function round_(n, d) { var p = Math.pow(10, d || 0); return Math.round(n * p) / p; }
function pad_(n, len) { var s = String(n); while (s.length < len) s = '0' + s; return s; }

// Parse tanggal format dd/MM/yyyy [HH:mm:ss] atau yyyy-MM-dd menjadi Date
function parseDate_(s) {
  s = str_(s);
  if (!s) return null;
  var m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) return new Date(+m[3], +m[2] - 1, +m[1], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
  return null;
}

function toTime_(s) { var d = parseDate_(s); return d ? d.getTime() : 0; }

// Teks waktu relatif untuk feed aktivitas
function ago_(s) {
  var d = parseDate_(s);
  if (!d) return s;
  var diff = (new Date().getTime() - d.getTime()) / 1000;
  if (diff < 60) return 'baru saja';
  if (diff < 3600) return Math.floor(diff / 60) + ' mnt lalu';
  if (diff < 86400) return Math.floor(diff / 3600) + ' jam lalu';
  if (diff < 86400 * 30) return Math.floor(diff / 86400) + ' hari lalu';
  return String(s).substr(0, 10);
}

function gradeOf_(n) {
  n = Number(n) || 0;
  if (n >= 90) return 'A';
  if (n >= 80) return 'B';
  if (n >= 70) return 'C';
  if (n >= 60) return 'D';
  return 'E';
}

// Rumus nilai akhir: Σ(skor × bobot) / 5  → skala 0 - 100
function hitungNilai_(skor, kriteriaAktif) {
  var total = 0;
  kriteriaAktif.forEach(function (k) {
    total += num_(skor[k.ID_Kriteria]) * num_(k.Bobot);
  });
  return round_(total / 5, 2);
}

// ======================= HELPER SHEET (BATCH) =======================
function ss_() { return SpreadsheetApp.getActiveSpreadsheet(); }

function sheet_(name) {
  var sh = ss_().getSheetByName(name);
  if (!sh) throw new Error('Sheet "' + name + '" tidak ditemukan. Jalankan setupDatabase() terlebih dahulu.');
  return sh;
}

function readHeaders_(sh) {
  var lc = sh.getLastColumn();
  if (lc < 1) return [];
  return sh.getRange(1, 1, 1, lc).getDisplayValues()[0].map(function (h) { return String(h).trim(); });
}

// Baca seluruh tabel sekaligus (batch) menjadi array object berbasis nama header
function readTable_(name) {
  var sh = sheet_(name);
  var lr = sh.getLastRow(), lc = sh.getLastColumn();
  if (lc < 1 || lr < 1) return { sheet: sh, headers: [], rows: [] };
  var values = sh.getRange(1, 1, lr, lc).getDisplayValues();
  var headers = values[0].map(function (h) { return String(h).trim(); });
  var rows = [];
  for (var r = 1; r < values.length; r++) {
    if (values[r].join('') === '') continue;
    var o = { _row: r + 1 };
    for (var c = 0; c < headers.length; c++) {
      if (headers[c]) o[headers[c]] = values[r][c];
    }
    rows.push(o);
  }
  return { sheet: sh, headers: headers, rows: rows };
}

function objToRow_(headers, obj) {
  return headers.map(function (h) {
    var v = obj[h];
    return (v === undefined || v === null) ? '' : String(v);
  });
}

// Insert (jika belum punya _row) atau update 1 baris utuh sekaligus
function writeRow_(table, obj) {
  var row = objToRow_(table.headers, obj);
  var sh = table.sheet;
  if (obj._row) {
    sh.getRange(obj._row, 1, 1, row.length).setNumberFormat('@').setValues([row]);
  } else {
    var r = sh.getLastRow() + 1;
    sh.getRange(r, 1, 1, row.length).setNumberFormat('@').setValues([row]);
    obj._row = r;
    table.rows.push(obj);
  }
}

// Tambah 1 baris hanya dengan membaca header (ringan untuk log)
function appendObj_(name, obj) {
  var sh = sheet_(name);
  var headers = readHeaders_(sh);
  var row = objToRow_(headers, obj);
  sh.getRange(sh.getLastRow() + 1, 1, 1, row.length).setNumberFormat('@').setValues([row]);
}

function clean_(o) {
  var r = {};
  for (var k in o) { if (k !== '_row') r[k] = o[k]; }
  return r;
}

function findBy_(rows, field, value) {
  for (var i = 0; i < rows.length; i++) { if (rows[i][field] === value) return rows[i]; }
  return null;
}

function paginate_(arr, page, limit) {
  page = Math.max(1, parseInt(page, 10) || 1);
  limit = Math.min(APP.MAX_LIMIT, Math.max(1, parseInt(limit, 10) || 20));
  var start = (page - 1) * limit;
  return { items: arr.slice(start, start + limit), total: arr.length, page: page, hasMore: (start + limit) < arr.length };
}

// ID sekuensial master data: EMP-0001, KRT-001
function nextSeqId_(rows, field, prefix, len) {
  var max = 0;
  rows.forEach(function (r) {
    var id = str_(r[field]);
    if (id.indexOf(prefix) === 0) {
      var n = parseInt(id.substr(prefix.length), 10);
      if (!isNaN(n) && n > max) max = n;
    }
  });
  return prefix + pad_(max + 1, len);
}

// ID transaksi harian: PNL-yyyyMMdd-0001 (reset setiap hari)
function nextDailyId_(rows, field, kode) {
  var prefix = kode + '-' + ymd_() + '-';
  return nextSeqId_(rows, field, prefix, 4);
}

function bumpDash_() {
  var p = PropertiesService.getScriptProperties();
  var v = parseInt(p.getProperty('DASH_VER') || '0', 10) + 1;
  p.setProperty('DASH_VER', String(v));
}

// URL tampilan foto profil dari ID file Google Drive ('' jika belum ada foto)
function fotoUrl_(id) {
  id = str_(id);
  return id ? 'https://drive.google.com/thumbnail?id=' + encodeURIComponent(id) + '&sz=w400' : '';
}

// Peta ID_Karyawan -> URL foto (dipakai untuk list/dashboard)
function fotoMap_(rows) {
  var m = {};
  (rows || readTable_(SH.KARYAWAN).rows).forEach(function (r) { if (r.Foto_ID) m[r.ID_Karyawan] = fotoUrl_(r.Foto_ID); });
  return m;
}

function log_(user, aksi, target, ket) {
  try {
    appendObj_(SH.LOG, {
      Timestamp: now_(),
      Username: user ? user.username : '-',
      Nama: user ? user.nama : '-',
      Aksi: aksi,
      Target: target || '',
      Keterangan: ket || ''
    });
  } catch (e) {
    console.error('Gagal menulis log: ' + e.message);
  }
}

// ======================= AUTENTIKASI & SESI =======================
function hashPassword_(username, password) {
  var raw = APP.SALT + '|' + String(username).trim().toLowerCase() + '|' + String(password);
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, raw, Utilities.Charset.UTF_8);
  return bytes.map(function (b) {
    var v = (b < 0 ? b + 256 : b).toString(16);
    return v.length === 1 ? '0' + v : v;
  }).join('');
}

// Validasi token di setiap pemanggilan backend
function auth_(token, roles) {
  if (!token) throw new Error('SESSION_EXPIRED');
  var cache = CacheService.getScriptCache();
  var raw = cache.get('sess_' + token);
  if (!raw) throw new Error('SESSION_EXPIRED');
  cache.put('sess_' + token, raw, APP.SESSION_TTL); // perpanjang sesi
  var user = JSON.parse(raw);
  if (roles && roles.indexOf(user.role) === -1) throw new Error('Akses ditolak untuk role ' + user.role + '.');
  return user;
}

function penilaiId_(user) { return user.idKaryawan || user.username; }

function login(username, password) {
  try {
    username = str_(username);
    password = String(password || '');
    if (!username || !password) throw new Error('Username dan password wajib diisi.');
    var t = readTable_(SH.USERS);
    var u = null;
    t.rows.forEach(function (r) { if (str_(r.Username).toLowerCase() === username.toLowerCase()) u = r; });
    if (!u || u.Password_Hash !== hashPassword_(u.Username, password)) throw new Error('Username atau password salah.');
    if (u.Status !== 'Aktif') throw new Error('Akun Anda dinonaktifkan. Hubungi Admin HR.');

    var user = { username: u.Username, nama: u.Nama, role: u.Role, idKaryawan: u.ID_Karyawan };
    var token = Utilities.getUuid();
    CacheService.getScriptCache().put('sess_' + token, JSON.stringify(user), APP.SESSION_TTL);

    u.Last_Login = now_();
    writeRow_(t, u);
    log_(user, 'login ke aplikasi', '', '');
    SpreadsheetApp.flush();
    return ok_({ token: token, user: user }, 'Login berhasil');
  } catch (e) {
    return err_(e);
  }
}

function logout(token) {
  try {
    if (token) CacheService.getScriptCache().remove('sess_' + token);
    return ok_(null, 'Logout berhasil');
  } catch (e) {
    return err_(e);
  }
}

function changePassword(token, oldPw, newPw) {
  try {
    var user = auth_(token);
    oldPw = String(oldPw || '');
    newPw = String(newPw || '');
    if (newPw.length < 6) throw new Error('Password baru minimal 6 karakter.');
    var t = readTable_(SH.USERS);
    var u = findBy_(t.rows, 'Username', user.username);
    if (!u) throw new Error('User tidak ditemukan.');
    if (u.Password_Hash !== hashPassword_(u.Username, oldPw)) throw new Error('Password lama tidak sesuai.');
    u.Password_Hash = hashPassword_(u.Username, newPw);
    writeRow_(t, u);
    log_(user, 'mengganti password', user.username, '');
    SpreadsheetApp.flush();
    return ok_(null, 'Password berhasil diganti');
  } catch (e) {
    return err_(e);
  }
}

// ======================= DATA AWAL =======================
function getPeriodeList_() {
  return readTable_(SH.PERIODE).rows.map(clean_).sort(function (a, b) {
    return toTime_(a.Tgl_Mulai) - toTime_(b.Tgl_Mulai);
  });
}

function periodeMap_() {
  var m = {};
  getPeriodeList_().forEach(function (p) { m[p.ID_Periode] = p.Nama_Periode; });
  return m;
}

function kriteriaOut_(r) {
  var o = clean_(r);
  o.Bobot = num_(r.Bobot);
  o.Urutan = num_(r.Urutan);
  return o;
}

function getKriteriaList_() {
  return readTable_(SH.KRITERIA).rows.map(kriteriaOut_).sort(function (a, b) { return a.Urutan - b.Urutan; });
}

function notifFromRows_(user, rows) {
  if (user.role === APP.ROLE_ADMIN) {
    return rows.filter(function (r) { return r.Status === 'Diajukan'; }).length;
  }
  if (user.role === APP.ROLE_PENILAI) {
    var pid = penilaiId_(user);
    return rows.filter(function (r) { return r.Status === 'Revisi' && r.ID_Penilai === pid; }).length;
  }
  return 0;
}

function getInitData(token) {
  try {
    var user = auth_(token);
    return ok_({
      user: user,
      namaPT: APP.NAMA_PT,
      periode: getPeriodeList_(),
      kriteria: getKriteriaList_(),
      divisi: DIVISI,
      jabatan: JABATAN,
      kriteriaRekan: getKriteriaRekanList_(),
      profil: profil_(user, true),
      minPeer: APP.MIN_PEER,
      notif: notifFromRows_(user, readTable_(SH.PENILAIAN).rows)
    });
  } catch (e) {
    return err_(e);
  }
}

// ======================= DASHBOARD =======================
function getDashboardData(token, idPeriode) {
  try {
    var user = auth_(token, [APP.ROLE_ADMIN, APP.ROLE_PENILAI]);
    idPeriode = str_(idPeriode) || 'ALL';
    var ver = PropertiesService.getScriptProperties().getProperty('DASH_VER') || '0';
    var scope = (user.role === APP.ROLE_ADMIN) ? 'ADM' : penilaiId_(user);
    var key = 'dash_' + ver + '_' + idPeriode + '_' + scope;
    var cache = CacheService.getScriptCache();
    var hit = cache.get(key);
    if (hit) return ok_(JSON.parse(hit));
    var data = buildDashboard_(user, idPeriode);
    try { cache.put(key, JSON.stringify(data), APP.DASH_TTL); } catch (x) { /* abaikan jika data terlalu besar */ }
    return ok_(data);
  } catch (e) {
    return err_(e);
  }
}

function readLastLogs_(n) {
  var sh = sheet_(SH.LOG);
  var lr = sh.getLastRow(), lc = sh.getLastColumn();
  if (lr < 2) return [];
  var headers = readHeaders_(sh);
  var start = Math.max(2, lr - n + 1);
  var values = sh.getRange(start, 1, lr - start + 1, lc).getDisplayValues();
  var out = values.map(function (v) {
    var o = {};
    headers.forEach(function (h, i) { if (h) o[h] = v[i]; });
    o.Ago = ago_(o.Timestamp);
    return o;
  });
  return out.reverse();
}

function buildDashboard_(user, idPeriode) {
  var periodes = getPeriodeList_();
  var karAll = readTable_(SH.KARYAWAN).rows;
  var fm = fotoMap_(karAll);
  var kar = karAll.filter(function (r) { return r.Status === 'Aktif'; });
  var aktifMap = {};
  kar.forEach(function (k) { aktifMap[k.ID_Karyawan] = k; });
  var semua = readTable_(SH.PENILAIAN).rows;
  var isAll = (idPeriode === 'ALL');
  var cur = isAll ? semua : semua.filter(function (p) { return p.ID_Periode === idPeriode; });

  // Cari periode sebelumnya untuk perbandingan tren
  var idx = -1, prev = null;
  if (!isAll) {
    for (var i = 0; i < periodes.length; i++) { if (periodes[i].ID_Periode === idPeriode) idx = i; }
    if (idx > 0) {
      var pv = periodes[idx - 1].ID_Periode;
      prev = semua.filter(function (p) { return p.ID_Periode === pv; });
    }
  }

  function stat(list) {
    var s = { selesai: 0, pending: 0, sum: 0, n: 0 };
    list.forEach(function (p) {
      if (p.Status === 'Selesai') { s.selesai++; s.sum += num_(p.Nilai_Akhir); s.n++; }
      else if (p.Status === 'Diajukan') s.pending++;
    });
    s.avg = s.n ? s.sum / s.n : 0;
    return s;
  }
  function trend(a, b) {
    if (b === null || b === undefined) return null;
    if (b === 0) return a > 0 ? 100 : 0;
    return round_((a - b) / b * 100, 1);
  }
  var cs = stat(cur), ps = prev ? stat(prev) : null;

  // Progres per divisi (semua divisi master selalu tampil)
  var kelipatan = isAll ? Math.max(periodes.length, 1) : 1;
  var div = {}, urutan = DIVISI.slice();
  DIVISI.forEach(function (d) { div[d] = { nama: d, total: 0, dinilai: 0 }; });
  kar.forEach(function (k) {
    var d = k.Divisi || 'Lainnya';
    if (!div[d]) { div[d] = { nama: d, total: 0, dinilai: 0 }; urutan.push(d); }
    div[d].total += kelipatan;
  });
  cur.forEach(function (p) {
    if (p.Status === 'Draft') return;
    var k = aktifMap[p.ID_Karyawan];
    if (!k) return;
    var d = k.Divisi || 'Lainnya';
    if (div[d]) div[d].dinilai++;
  });
  var divList = urutan.map(function (key) {
    var x = div[key];
    x.persen = x.total ? Math.min(100, Math.round(x.dinilai / x.total * 100)) : 0;
    return x;
  });

  // Distribusi grade (selain Draft)
  var grade = { A: 0, B: 0, C: 0, D: 0, E: 0 }, gTotal = 0;
  cur.forEach(function (p) {
    if (p.Status === 'Draft' || !grade.hasOwnProperty(p.Grade)) return;
    grade[p.Grade]++;
    gTotal++;
  });

  // Top performer
  var top = cur.filter(function (p) { return p.Status === 'Selesai'; })
    .sort(function (a, b) { return num_(b.Nilai_Akhir) - num_(a.Nilai_Akhir); })
    .slice(0, 5)
    .map(function (p) {
      return { ID_Penilaian: p.ID_Penilaian, Nama_Karyawan: p.Nama_Karyawan, Jabatan: p.Jabatan, Divisi: p.Divisi, Nilai_Akhir: num_(p.Nilai_Akhir), Grade: p.Grade, Foto: fm[p.ID_Karyawan] || '' };
    });

  // Jadwal periode
  var pj = (!isAll && idx > -1) ? periodes[idx] : null;
  if (!pj) pj = periodes.filter(function (p) { return p.Status === 'Aktif'; })[0] || periodes[periodes.length - 1] || null;
  var jadwal = { nama: pj ? pj.Nama_Periode : '', items: [] };
  if (pj) {
    jadwal.items = [
      { label: 'Periode Penilaian Dimulai', tanggal: pj.Tgl_Mulai },
      { label: 'Batas Pengisian Penilaian', tanggal: pj.Batas_Pengisian },
      { label: 'Batas Persetujuan HR', tanggal: pj.Batas_Approval },
      { label: 'Penutupan & Rilis Hasil', tanggal: pj.Tgl_Selesai }
    ].filter(function (x) { return !!x.tanggal; });
  }

  // Board status (Penilai hanya melihat penilaian miliknya)
  var pid = penilaiId_(user);
  var board = {};
  STATUS_PENILAIAN.forEach(function (s) { board[s] = { count: 0, items: [] }; });
  cur.filter(function (p) { return user.role === APP.ROLE_ADMIN || p.ID_Penilai === pid; })
    .sort(function (a, b) { return toTime_(b.Updated_At) - toTime_(a.Updated_At); })
    .forEach(function (p) {
      var b = board[p.Status];
      if (!b) return;
      b.count++;
      if (b.items.length < 4) {
        b.items.push({ ID_Penilaian: p.ID_Penilaian, Nama_Karyawan: p.Nama_Karyawan, Divisi: p.Divisi, Nama_Penilai: p.Nama_Penilai, Nilai_Akhir: num_(p.Nilai_Akhir), Grade: p.Grade, Foto_Penilai: fm[p.ID_Penilai] || '' });
      }
    });

  return {
    periode: idPeriode,
    kpi: {
      totalKaryawan: kar.length,
      selesai: cs.selesai,
      selesaiTrend: ps ? trend(cs.selesai, ps.selesai) : null,
      pending: cs.pending,
      pendingTrend: ps ? trend(cs.pending, ps.pending) : null,
      avg: round_(cs.avg, 1),
      avgTrend: ps ? trend(cs.avg, ps.avg) : null
    },
    divisi: divList,
    grade: grade,
    gradeTotal: gTotal,
    top: top,
    jadwal: jadwal,
    aktivitas: readLastLogs_(5),
    board: board
  };
}

// ======================= KARYAWAN =======================
function karyawanOut_(r, namaMap) {
  var o = clean_(r);
  o.Atasan_Nama = (namaMap && r.Atasan_ID) ? (namaMap[r.Atasan_ID] || r.Atasan_ID) : '';
  o.Foto = fotoUrl_(r.Foto_ID);
  return o;
}

function getKaryawanList(token, q) {
  try {
    auth_(token, [APP.ROLE_ADMIN]);
    q = q || {};
    var s = str_(q.search).toLowerCase();
    var rows = readTable_(SH.KARYAWAN).rows;
    var namaMap = {};
    rows.forEach(function (r) { namaMap[r.ID_Karyawan] = r.Nama; });
    var hasil = rows.filter(function (r) {
      if (q.divisi && r.Divisi !== q.divisi) return false;
      if (q.jabatan && r.Jabatan !== q.jabatan) return false;
      if (q.status && r.Status !== q.status) return false;
      if (s) {
        var hay = (r.ID_Karyawan + ' ' + r.NIK + ' ' + r.Nama + ' ' + r.Jabatan + ' ' + r.Email).toLowerCase();
        if (hay.indexOf(s) === -1) return false;
      }
      return true;
    }).map(function (r) { return karyawanOut_(r, namaMap); });
    return ok_(paginate_(hasil, q.page, q.limit));
  } catch (e) {
    return err_(e);
  }
}

// Daftar ringkas karyawan aktif untuk dropdown (atasan / tautan user)
function getKaryawanLookup(token) {
  try {
    auth_(token, [APP.ROLE_ADMIN]);
    var list = readTable_(SH.KARYAWAN).rows
      .filter(function (r) { return r.Status === 'Aktif'; })
      .map(function (r) { return { id: r.ID_Karyawan, nama: r.Nama, jabatan: r.Jabatan, divisi: r.Divisi, foto: fotoUrl_(r.Foto_ID) }; })
      .sort(function (a, b) { return a.nama < b.nama ? -1 : 1; });
    return ok_(list);
  } catch (e) {
    return err_(e);
  }
}

function saveKaryawan(token, d) {
  try {
    var user = auth_(token, [APP.ROLE_ADMIN]);
    d = d || {};
    var nik = str_(d.NIK), nama = str_(d.Nama), jab = str_(d.Jabatan), divisi = str_(d.Divisi);
    if (!nik || !nama || !jab || !divisi) throw new Error('NIK, Nama, Jabatan, dan Divisi wajib diisi.');
    if (JABATAN.indexOf(jab) === -1) throw new Error('Jabatan harus salah satu dari: ' + JABATAN.join(', ') + '.');
    if (DIVISI.indexOf(divisi) === -1) throw new Error('Divisi harus salah satu dari: ' + DIVISI.join(', ') + '.');
    var id = str_(d.ID_Karyawan);
    var status = str_(d.Status) || 'Aktif';
    if (id && str_(d.Atasan_ID) === id) throw new Error('Atasan tidak boleh diri sendiri.');

    var lock = LockService.getScriptLock();
    lock.waitLock(20000);
    var obj, t;
    try {
      t = readTable_(SH.KARYAWAN);
      var dup = t.rows.filter(function (r) { return str_(r.NIK) === nik && r.ID_Karyawan !== id; });
      if (dup.length) throw new Error('NIK ' + nik + ' sudah dipakai oleh ' + dup[0].Nama + '.');
      // Aturan: 1 Kepala Divisi aktif per divisi
      if (jab === JAB_KEPALA && status === 'Aktif') cekKepalaUnik_(t.rows, divisi, id);
      // Atasan otomatis: Anggota Divisi tanpa atasan -> Kepala Divisi aktif di divisinya
      var atasan = str_(d.Atasan_ID);
      if (jab === JAB_ANGGOTA && !atasan) atasan = cariKepala_(t.rows, divisi);
      if (id) {
        obj = findBy_(t.rows, 'ID_Karyawan', id);
        if (!obj) throw new Error('Data karyawan tidak ditemukan.');
      } else {
        obj = { ID_Karyawan: nextSeqId_(t.rows, 'ID_Karyawan', 'EMP-', 4), Created_At: now_() };
      }
      obj.NIK = nik;
      obj.Nama = nama;
      obj.Jabatan = jab;
      obj.Divisi = divisi;
      obj.Tanggal_Masuk = str_(d.Tanggal_Masuk);
      obj.Email = str_(d.Email);
      obj.No_HP = str_(d.No_HP);
      obj.Atasan_ID = (atasan === obj.ID_Karyawan) ? '' : atasan;
      obj.Status = status;
      obj.Updated_At = now_();
      writeRow_(t, obj);
      SpreadsheetApp.flush();
    } finally {
      lock.releaseLock();
    }
    bumpDash_();
    log_(user, id ? 'memperbarui data karyawan' : 'menambah karyawan baru', obj.Nama, obj.ID_Karyawan);
    var namaMap = {};
    t.rows.forEach(function (r) { namaMap[r.ID_Karyawan] = r.Nama; });
    return ok_(karyawanOut_(obj, namaMap), 'Data karyawan tersimpan');
  } catch (e) {
    return err_(e);
  }
}

// Tolak jika divisi sudah punya Kepala Divisi aktif lain
function cekKepalaUnik_(rows, divisi, exceptId) {
  rows.forEach(function (r) {
    if (r.Divisi === divisi && r.Jabatan === JAB_KEPALA && r.Status === 'Aktif' && r.ID_Karyawan !== exceptId) {
      throw new Error('Divisi ' + divisi + ' sudah memiliki Kepala Divisi aktif: ' + r.Nama + '. Nonaktifkan dulu atau ubah jabatannya.');
    }
  });
}

// ID Kepala Divisi aktif pada divisi tertentu ('' jika belum ada)
function cariKepala_(rows, divisi) {
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (r.Divisi === divisi && r.Jabatan === JAB_KEPALA && r.Status === 'Aktif') return r.ID_Karyawan;
  }
  return '';
}

function setKaryawanStatus(token, id, status) {
  try {
    var user = auth_(token, [APP.ROLE_ADMIN]);
    if (['Aktif', 'Nonaktif'].indexOf(status) === -1) throw new Error('Status tidak valid.');
    var t = readTable_(SH.KARYAWAN);
    var obj = findBy_(t.rows, 'ID_Karyawan', str_(id));
    if (!obj) throw new Error('Data karyawan tidak ditemukan.');
    if (status === 'Aktif' && obj.Jabatan === JAB_KEPALA) cekKepalaUnik_(t.rows, obj.Divisi, obj.ID_Karyawan);
    obj.Status = status;
    obj.Updated_At = now_();
    writeRow_(t, obj);
    SpreadsheetApp.flush();
    bumpDash_();
    log_(user, status === 'Aktif' ? 'mengaktifkan karyawan' : 'menonaktifkan karyawan', obj.Nama, obj.ID_Karyawan);
    return ok_(clean_(obj), 'Status diperbarui');
  } catch (e) {
    return err_(e);
  }
}

// ======================= KRITERIA =======================
function getKriteria(token) {
  try {
    auth_(token);
    return ok_(getKriteriaList_());
  } catch (e) {
    return err_(e);
  }
}

function saveKriteria(token, d) {
  try {
    var user = auth_(token, [APP.ROLE_ADMIN]);
    d = d || {};
    var nama = str_(d.Nama_Kriteria), kat = str_(d.Kategori), bobot = num_(d.Bobot);
    if (!nama || !kat) throw new Error('Kategori dan Nama Kriteria wajib diisi.');
    if (bobot <= 0 || bobot > 100) throw new Error('Bobot harus di antara 1 sampai 100.');
    var lock = LockService.getScriptLock();
    lock.waitLock(20000);
    var obj;
    try {
      var t = readTable_(SH.KRITERIA);
      var id = str_(d.ID_Kriteria);
      if (id) {
        obj = findBy_(t.rows, 'ID_Kriteria', id);
        if (!obj) throw new Error('Kriteria tidak ditemukan.');
      } else {
        obj = { ID_Kriteria: nextSeqId_(t.rows, 'ID_Kriteria', 'KRT-', 3), Status: 'Aktif' };
      }
      obj.Kategori = kat;
      obj.Nama_Kriteria = nama;
      obj.Deskripsi = str_(d.Deskripsi);
      obj.Bobot = String(round_(bobot, 2));
      obj.Urutan = String(parseInt(d.Urutan, 10) || (t.rows.length + 1));
      obj.Status = str_(d.Status) || obj.Status || 'Aktif';
      writeRow_(t, obj);
      SpreadsheetApp.flush();
    } finally {
      lock.releaseLock();
    }
    bumpDash_();
    log_(user, 'menyimpan kriteria penilaian', obj.Nama_Kriteria, 'Bobot ' + obj.Bobot + '%');
    return ok_(kriteriaOut_(obj), 'Kriteria tersimpan');
  } catch (e) {
    return err_(e);
  }
}

function setKriteriaStatus(token, id, status) {
  try {
    var user = auth_(token, [APP.ROLE_ADMIN]);
    if (['Aktif', 'Nonaktif'].indexOf(status) === -1) throw new Error('Status tidak valid.');
    var t = readTable_(SH.KRITERIA);
    var obj = findBy_(t.rows, 'ID_Kriteria', str_(id));
    if (!obj) throw new Error('Kriteria tidak ditemukan.');
    obj.Status = status;
    writeRow_(t, obj);
    SpreadsheetApp.flush();
    bumpDash_();
    log_(user, 'mengubah status kriteria', obj.Nama_Kriteria, status);
    return ok_(kriteriaOut_(obj), 'Status kriteria diperbarui');
  } catch (e) {
    return err_(e);
  }
}

// ======================= PERIODE =======================
function savePeriode(token, d) {
  try {
    var user = auth_(token, [APP.ROLE_ADMIN]);
    d = d || {};
    var nama = str_(d.Nama_Periode), tahun = str_(d.Tahun);
    if (!nama || !tahun) throw new Error('Nama periode dan tahun wajib diisi.');
    if (!parseDate_(d.Tgl_Mulai) || !parseDate_(d.Tgl_Selesai)) throw new Error('Tanggal mulai dan selesai wajib diisi.');
    if (toTime_(d.Tgl_Selesai) < toTime_(d.Tgl_Mulai)) throw new Error('Tanggal selesai harus setelah tanggal mulai.');
    var lock = LockService.getScriptLock();
    lock.waitLock(20000);
    var obj;
    try {
      var t = readTable_(SH.PERIODE);
      var id = str_(d.ID_Periode);
      if (id) {
        obj = findBy_(t.rows, 'ID_Periode', id);
        if (!obj) throw new Error('Periode tidak ditemukan.');
      } else {
        obj = { ID_Periode: nextSeqId_(t.rows, 'ID_Periode', 'PRD-' + tahun + '-', 2) };
      }
      obj.Nama_Periode = nama;
      obj.Tahun = tahun;
      obj.Tgl_Mulai = str_(d.Tgl_Mulai);
      obj.Tgl_Selesai = str_(d.Tgl_Selesai);
      obj.Batas_Pengisian = str_(d.Batas_Pengisian);
      obj.Batas_Approval = str_(d.Batas_Approval);
      obj.Status = str_(d.Status) || 'Draft';
      writeRow_(t, obj);
      SpreadsheetApp.flush();
    } finally {
      lock.releaseLock();
    }
    bumpDash_();
    log_(user, 'menyimpan periode penilaian', obj.Nama_Periode, obj.Status);
    return ok_(clean_(obj), 'Periode tersimpan');
  } catch (e) {
    return err_(e);
  }
}

// ======================= USERS =======================
function userOut_(r) {
  var o = clean_(r);
  delete o.Password_Hash;
  return o;
}

function getUserList(token, q) {
  try {
    auth_(token, [APP.ROLE_ADMIN]);
    q = q || {};
    var s = str_(q.search).toLowerCase();
    var hasil = readTable_(SH.USERS).rows.filter(function (r) {
      if (q.role && r.Role !== q.role) return false;
      if (s && (r.Username + ' ' + r.Nama + ' ' + r.Role).toLowerCase().indexOf(s) === -1) return false;
      return true;
    }).map(userOut_);
    return ok_(paginate_(hasil, q.page, q.limit));
  } catch (e) {
    return err_(e);
  }
}

function saveUser(token, d) {
  try {
    var user = auth_(token, [APP.ROLE_ADMIN]);
    d = d || {};
    var uname = str_(d.Username), nama = str_(d.Nama), role = str_(d.Role);
    if (!uname || !nama || !role) throw new Error('Username, Nama, dan Role wajib diisi.');
    if (!/^[A-Za-z0-9._-]{3,30}$/.test(uname)) throw new Error('Username 3-30 karakter (huruf, angka, titik, strip).');
    if ([APP.ROLE_ADMIN, APP.ROLE_PENILAI, APP.ROLE_KARYAWAN].indexOf(role) === -1) throw new Error('Role tidak valid.');
    var lock = LockService.getScriptLock();
    lock.waitLock(20000);
    var obj;
    try {
      var t = readTable_(SH.USERS);
      var ada = null;
      t.rows.forEach(function (r) { if (str_(r.Username).toLowerCase() === uname.toLowerCase()) ada = r; });
      if (d.isNew) {
        if (ada) throw new Error('Username "' + uname + '" sudah digunakan.');
        if (String(d.Password || '').length < 6) throw new Error('Password minimal 6 karakter.');
        obj = { Username: uname, Password_Hash: hashPassword_(uname, d.Password), Last_Login: '' };
      } else {
        if (!ada) throw new Error('User tidak ditemukan.');
        obj = ada;
        if (obj.Username === user.username && str_(d.Status) === 'Nonaktif') throw new Error('Anda tidak bisa menonaktifkan akun sendiri.');
      }
      obj.Nama = nama;
      obj.Role = role;
      obj.ID_Karyawan = str_(d.ID_Karyawan);
      obj.Status = str_(d.Status) || 'Aktif';
      writeRow_(t, obj);
      SpreadsheetApp.flush();
    } finally {
      lock.releaseLock();
    }
    log_(user, d.isNew ? 'menambah user baru' : 'memperbarui user', obj.Username, obj.Role);
    return ok_(userOut_(obj), 'User tersimpan');
  } catch (e) {
    return err_(e);
  }
}

function resetPassword(token, username, newPw) {
  try {
    var user = auth_(token, [APP.ROLE_ADMIN]);
    newPw = String(newPw || '');
    if (newPw.length < 6) throw new Error('Password minimal 6 karakter.');
    var t = readTable_(SH.USERS);
    var obj = findBy_(t.rows, 'Username', str_(username));
    if (!obj) throw new Error('User tidak ditemukan.');
    obj.Password_Hash = hashPassword_(obj.Username, newPw);
    writeRow_(t, obj);
    SpreadsheetApp.flush();
    log_(user, 'mereset password user', obj.Username, '');
    return ok_(null, 'Password berhasil direset');
  } catch (e) {
    return err_(e);
  }
}

// ======================= PENILAIAN =======================
function penilaianOut_(r, pm, fm) {
  var o = clean_(r);
  delete o.Skor_JSON;
  o.Nilai_Akhir = num_(r.Nilai_Akhir);
  o.Nama_Periode = (pm && pm[r.ID_Periode]) ? pm[r.ID_Periode] : r.ID_Periode;
  o.Foto = (fm && fm[r.ID_Karyawan]) ? fm[r.ID_Karyawan] : '';
  return o;
}

function canView_(user, p) {
  if (user.role === APP.ROLE_ADMIN) return true;
  var milikSendiri = user.idKaryawan && p.ID_Karyawan === user.idKaryawan && p.Status === 'Selesai';
  if (user.role === APP.ROLE_PENILAI) return p.ID_Penilai === penilaiId_(user) || milikSendiri;
  return milikSendiri;
}

// Daftar karyawan yang bisa dinilai oleh user + status penilaian di periode terpilih
function getBawahan(token, q) {
  try {
    var user = auth_(token, [APP.ROLE_ADMIN, APP.ROLE_PENILAI]);
    q = q || {};
    var pid = penilaiId_(user);
    var s = str_(q.search).toLowerCase();
    var idPeriode = str_(q.idPeriode);
    var kar = readTable_(SH.KARYAWAN).rows.filter(function (r) {
      if (r.Status !== 'Aktif') return false;
      if (user.idKaryawan && r.ID_Karyawan === user.idKaryawan) return false;
      if (user.role !== APP.ROLE_ADMIN && r.Atasan_ID !== pid) return false;
      if (s && (r.ID_Karyawan + ' ' + r.NIK + ' ' + r.Nama + ' ' + r.Jabatan + ' ' + r.Divisi).toLowerCase().indexOf(s) === -1) return false;
      return true;
    }).sort(function (a, b) { return a.Nama < b.Nama ? -1 : 1; });

    var map = {};
    if (idPeriode) {
      readTable_(SH.PENILAIAN).rows.forEach(function (p) {
        if (p.ID_Periode === idPeriode) {
          map[p.ID_Karyawan] = { ID_Penilaian: p.ID_Penilaian, Status: p.Status, Nilai_Akhir: num_(p.Nilai_Akhir), Grade: p.Grade };
        }
      });
    }
    var items = kar.map(function (r) {
      var o = clean_(r);
      o.Foto = fotoUrl_(r.Foto_ID);
      o.penilaian = map[r.ID_Karyawan] || null;
      return o;
    });
    return ok_(paginate_(items, q.page, q.limit || 12));
  } catch (e) {
    return err_(e);
  }
}

function filterPenilaian_(user, q) {
  var pid = penilaiId_(user);
  var mode = q.mode || 'laporan';
  var pm = periodeMap_();
  var s = str_(q.search).toLowerCase();
  var rows = readTable_(SH.PENILAIAN).rows.filter(function (r) {
    if (mode === 'approval') {
      if (user.role !== APP.ROLE_ADMIN || r.Status !== 'Diajukan') return false;
    } else if (mode === 'saya') {
      if (!user.idKaryawan || r.ID_Karyawan !== user.idKaryawan || r.Status !== 'Selesai') return false;
    } else {
      if (user.role === APP.ROLE_KARYAWAN) return false;
      if (user.role === APP.ROLE_PENILAI && r.ID_Penilai !== pid) return false;
    }
    if (q.periode && r.ID_Periode !== q.periode) return false;
    if (q.divisi && r.Divisi !== q.divisi) return false;
    if (q.grade && r.Grade !== q.grade) return false;
    if (q.status && r.Status !== q.status) return false;
    if (s) {
      var hay = (r.ID_Penilaian + ' ' + r.ID_Karyawan + ' ' + r.Nama_Karyawan + ' ' + r.Jabatan + ' ' + r.Nama_Penilai).toLowerCase();
      if (hay.indexOf(s) === -1) return false;
    }
    return true;
  });
  rows.sort(function (a, b) { return toTime_(b.Updated_At) - toTime_(a.Updated_At); });
  var fm = fotoMap_();
  return rows.map(function (r) { return penilaianOut_(r, pm, fm); });
}

function getPenilaianList(token, q) {
  try {
    var user = auth_(token);
    q = q || {};
    if (q.mode === 'approval' && user.role !== APP.ROLE_ADMIN) throw new Error('Akses ditolak.');
    return ok_(paginate_(filterPenilaian_(user, q), q.page, q.limit));
  } catch (e) {
    return err_(e);
  }
}

// Data lengkap (tanpa paginasi) untuk Cetak / Export CSV
function getLaporanExport(token, q) {
  try {
    var user = auth_(token, [APP.ROLE_ADMIN, APP.ROLE_PENILAI]);
    q = q || {};
    q.mode = 'laporan';
    return ok_(filterPenilaian_(user, q).slice(0, APP.MAX_EXPORT));
  } catch (e) {
    return err_(e);
  }
}

function getPenilaianDetail(token, id) {
  try {
    var user = auth_(token);
    var p = findBy_(readTable_(SH.PENILAIAN).rows, 'ID_Penilaian', str_(id));
    if (!p) throw new Error('Data penilaian tidak ditemukan.');
    if (!canView_(user, p)) throw new Error('Anda tidak memiliki akses ke penilaian ini.');
    var kmap = {};
    readTable_(SH.KRITERIA).rows.forEach(function (k) { kmap[k.ID_Kriteria] = k; });
    var skor = {};
    try { skor = JSON.parse(p.Skor_JSON || '{}'); } catch (x) { skor = {}; }
    var detail = Object.keys(skor).map(function (kid) {
      var k = kmap[kid] || {};
      return { ID_Kriteria: kid, Kategori: k.Kategori || '-', Nama_Kriteria: k.Nama_Kriteria || kid, Bobot: num_(k.Bobot), Urutan: num_(k.Urutan), Skor: num_(skor[kid]) };
    }).sort(function (a, b) { return a.Urutan - b.Urutan; });
    var out = penilaianOut_(p, periodeMap_(), fotoMap_());
    out.Skor = skor;
    out.Detail = detail;
    return ok_(out);
  } catch (e) {
    return err_(e);
  }
}

function savePenilaian(token, d) {
  try {
    var user = auth_(token, [APP.ROLE_ADMIN, APP.ROLE_PENILAI]);
    d = d || {};
    var pid = penilaiId_(user);
    var statusBaru = (d.aksi === 'ajukan') ? 'Diajukan' : 'Draft';
    var idPeriode = str_(d.ID_Periode), idKar = str_(d.ID_Karyawan), idPen = str_(d.ID_Penilaian);
    if (!idPeriode || !idKar) throw new Error('Periode dan karyawan wajib dipilih.');

    // Validasi periode
    var periode = findBy_(getPeriodeList_(), 'ID_Periode', idPeriode);
    if (!periode) throw new Error('Periode tidak ditemukan.');
    if (periode.Status !== 'Aktif') throw new Error('Periode ' + periode.Nama_Periode + ' tidak sedang aktif.');

    // Validasi karyawan & hak menilai
    var kar = findBy_(readTable_(SH.KARYAWAN).rows, 'ID_Karyawan', idKar);
    if (!kar || kar.Status !== 'Aktif') throw new Error('Karyawan tidak ditemukan atau tidak aktif.');
    if (user.idKaryawan && kar.ID_Karyawan === user.idKaryawan) throw new Error('Anda tidak dapat menilai diri sendiri.');
    if (user.role !== APP.ROLE_ADMIN && kar.Atasan_ID !== pid) throw new Error('Anda bukan atasan langsung dari ' + kar.Nama + '.');

    // Validasi kriteria & skor (nilai dihitung ulang di backend)
    var aktif = getKriteriaList_().filter(function (k) { return k.Status === 'Aktif'; });
    var totalBobot = round_(aktif.reduce(function (a, k) { return a + num_(k.Bobot); }, 0), 2);
    if (totalBobot !== 100) throw new Error('Total bobot kriteria aktif ' + totalBobot + '%. Harus tepat 100% sebelum menilai.');
    var input = d.skor || {}, skor = {}, kurang = [];
    aktif.forEach(function (k) {
      var v = parseInt(input[k.ID_Kriteria], 10);
      if (v >= 1 && v <= 5) skor[k.ID_Kriteria] = v;
      else kurang.push(k.Nama_Kriteria);
    });
    if (statusBaru === 'Diajukan') {
      if (kurang.length) throw new Error('Skor belum lengkap: ' + kurang.join(', ') + '.');
      if (REKOMENDASI.indexOf(str_(d.Rekomendasi)) === -1) throw new Error('Rekomendasi wajib dipilih.');
    }
    var nilai = hitungNilai_(skor, aktif);
    var grade = gradeOf_(nilai);

    var lock = LockService.getScriptLock();
    lock.waitLock(20000);
    var obj, t, isNew = false;
    try {
      t = readTable_(SH.PENILAIAN);
      var existing = null;
      t.rows.forEach(function (r) { if (r.ID_Periode === idPeriode && r.ID_Karyawan === idKar) existing = r; });
      if (idPen) {
        obj = findBy_(t.rows, 'ID_Penilaian', idPen);
        if (!obj) throw new Error('Data penilaian tidak ditemukan.');
        if (existing && existing.ID_Penilaian !== obj.ID_Penilaian) throw new Error('Data penilaian ganda terdeteksi.');
      } else {
        if (existing) throw new Error(kar.Nama + ' sudah memiliki penilaian di periode ini (' + existing.ID_Penilaian + ').');
        isNew = true;
        obj = {
          ID_Penilaian: nextDailyId_(t.rows, 'ID_Penilaian', 'PNL'),
          Tanggal: now_(),
          Created_At: now_(),
          ID_Penilai: pid,
          Nama_Penilai: user.nama,
          Catatan_HR: ''
        };
      }
      if (!isNew) {
        if (['Draft', 'Revisi'].indexOf(obj.Status) === -1) throw new Error('Penilaian berstatus ' + obj.Status + ' tidak dapat diubah.');
        if (user.role !== APP.ROLE_ADMIN && obj.ID_Penilai !== pid) throw new Error('Anda bukan penilai dari data ini.');
      }
      obj.ID_Periode = idPeriode;
      obj.ID_Karyawan = kar.ID_Karyawan;
      obj.Nama_Karyawan = kar.Nama;
      obj.Divisi = kar.Divisi;
      obj.Jabatan = kar.Jabatan;
      obj.Skor_JSON = JSON.stringify(skor);
      obj.Nilai_Akhir = nilai.toFixed(2);
      obj.Grade = grade;
      obj.Kekuatan = str_(d.Kekuatan);
      obj.Area_Pengembangan = str_(d.Area_Pengembangan);
      obj.Rekomendasi = str_(d.Rekomendasi);
      obj.Status = statusBaru;
      obj.Updated_At = now_();
      writeRow_(t, obj);
      SpreadsheetApp.flush();
    } finally {
      lock.releaseLock();
    }
    bumpDash_();
    log_(user, statusBaru === 'Diajukan' ? 'mengajukan penilaian' : 'menyimpan draft penilaian', kar.Nama, periode.Nama_Periode);
    return ok_({ penilaian: penilaianOut_(obj, periodeMap_()), notif: notifFromRows_(user, t.rows) },
      statusBaru === 'Diajukan' ? 'Penilaian diajukan ke HR' : 'Draft tersimpan');
  } catch (e) {
    return err_(e);
  }
}

function ubahStatusPenilaian_(token, id, statusBaru, catatan) {
  var user = auth_(token, [APP.ROLE_ADMIN]);
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  var obj, t;
  try {
    t = readTable_(SH.PENILAIAN);
    obj = findBy_(t.rows, 'ID_Penilaian', str_(id));
    if (!obj) throw new Error('Data penilaian tidak ditemukan.');
    if (obj.Status !== 'Diajukan') throw new Error('Hanya penilaian berstatus Diajukan yang bisa diproses (status saat ini: ' + obj.Status + ').');
    obj.Status = statusBaru;
    if (catatan !== undefined) obj.Catatan_HR = catatan;
    obj.Updated_At = now_();
    writeRow_(t, obj);
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
  bumpDash_();
  log_(user, statusBaru === 'Selesai' ? 'menyetujui penilaian' : 'mengembalikan penilaian untuk revisi', obj.Nama_Karyawan, catatan || obj.ID_Penilaian);
  return { penilaian: penilaianOut_(obj, periodeMap_()), notif: notifFromRows_(user, t.rows) };
}

function approvePenilaian(token, id) {
  try {
    return ok_(ubahStatusPenilaian_(token, id, 'Selesai'), 'Penilaian disetujui');
  } catch (e) {
    return err_(e);
  }
}

function revisiPenilaian(token, id, catatan) {
  try {
    catatan = str_(catatan);
    if (!catatan) throw new Error('Catatan revisi wajib diisi.');
    return ok_(ubahStatusPenilaian_(token, id, 'Revisi', catatan), 'Penilaian dikembalikan untuk revisi');
  } catch (e) {
    return err_(e);
  }
}

// ======================= PENILAIAN REKAN KERJA (PER DIVISI) =======================
// Aturan: sesama Anggota Divisi aktif di divisi yang sama saling menilai, 1x per periode.
// Nilai rekan = rata-rata skor kriteria rekan ÷ 5 × 100 (informasi pendamping, tidak mengubah nilai akhir).
// Nama penilai hanya terlihat oleh Admin HR.

// withFoto = true -> sertakan URL foto profil (dipakai getInitData)
function profil_(user, withFoto) {
  var k = user.idKaryawan ? findBy_(readTable_(SH.KARYAWAN).rows, 'ID_Karyawan', user.idKaryawan) : null;
  var out = k ? { jabatan: k.Jabatan, divisi: k.Divisi, status: k.Status } : { jabatan: '', divisi: '' };
  if (withFoto) {
    if (k) out.foto = fotoUrl_(k.Foto_ID);
    else {
      var u = findBy_(readTable_(SH.USERS).rows, 'Username', user.username);
      out.foto = u ? fotoUrl_(u.Foto_ID) : '';
    }
  }
  return out;
}

function kriteriaRekanOut_(r) {
  var o = clean_(r);
  o.Urutan = num_(r.Urutan);
  return o;
}

function getKriteriaRekanList_() {
  try {
    return readTable_(SH.KRITERIA_REKAN).rows.map(kriteriaRekanOut_).sort(function (a, b) { return a.Urutan - b.Urutan; });
  } catch (e) {
    return []; // sheet belum dibuat (setupDatabase belum dijalankan ulang)
  }
}

function saveKriteriaRekan(token, d) {
  try {
    var user = auth_(token, [APP.ROLE_ADMIN]);
    d = d || {};
    var nama = str_(d.Nama_Kriteria);
    if (!nama) throw new Error('Nama kriteria wajib diisi.');
    var lock = LockService.getScriptLock();
    lock.waitLock(20000);
    var obj;
    try {
      var t = readTable_(SH.KRITERIA_REKAN);
      var id = str_(d.ID_Kriteria);
      if (id) {
        obj = findBy_(t.rows, 'ID_Kriteria', id);
        if (!obj) throw new Error('Kriteria rekan tidak ditemukan.');
      } else {
        obj = { ID_Kriteria: nextSeqId_(t.rows, 'ID_Kriteria', 'KRP-', 3) };
      }
      obj.Nama_Kriteria = nama;
      obj.Deskripsi = str_(d.Deskripsi);
      obj.Urutan = String(parseInt(d.Urutan, 10) || (t.rows.length + 1));
      obj.Status = str_(d.Status) || obj.Status || 'Aktif';
      writeRow_(t, obj);
      SpreadsheetApp.flush();
    } finally {
      lock.releaseLock();
    }
    log_(user, 'menyimpan kriteria penilaian rekan', obj.Nama_Kriteria, obj.Status);
    return ok_(kriteriaRekanOut_(obj), 'Kriteria rekan tersimpan');
  } catch (e) {
    return err_(e);
  }
}

function setKriteriaRekanStatus(token, id, status) {
  try {
    var user = auth_(token, [APP.ROLE_ADMIN]);
    if (['Aktif', 'Nonaktif'].indexOf(status) === -1) throw new Error('Status tidak valid.');
    var t = readTable_(SH.KRITERIA_REKAN);
    var obj = findBy_(t.rows, 'ID_Kriteria', str_(id));
    if (!obj) throw new Error('Kriteria rekan tidak ditemukan.');
    obj.Status = status;
    writeRow_(t, obj);
    SpreadsheetApp.flush();
    log_(user, 'mengubah status kriteria rekan', obj.Nama_Kriteria, status);
    return ok_(kriteriaRekanOut_(obj), 'Status kriteria rekan diperbarui');
  } catch (e) {
    return err_(e);
  }
}

// Data karyawan milik user login (wajib Anggota Divisi aktif untuk menilai rekan)
function meAnggota_(user, karRows) {
  var me = user.idKaryawan ? findBy_(karRows, 'ID_Karyawan', user.idKaryawan) : null;
  if (!me || me.Status !== 'Aktif') return { ok: false, reason: 'Akun Anda belum ditautkan ke data karyawan aktif. Hubungi Admin HR.' };
  if (me.Jabatan !== JAB_ANGGOTA) return { ok: false, reason: 'Penilaian rekan hanya untuk Anggota Divisi.' };
  return { ok: true, me: me };
}

// Daftar rekan satu divisi + status sudah/belum dinilai oleh user di periode terpilih
function getRekanList(token, q) {
  try {
    var user = auth_(token);
    q = q || {};
    var karRows = readTable_(SH.KARYAWAN).rows;
    var chk = meAnggota_(user, karRows);
    if (!chk.ok) return ok_({ items: [], total: 0, page: 1, hasMore: false, meta: { allowed: false, reason: chk.reason } });
    var me = chk.me;
    var idPeriode = str_(q.idPeriode);
    var s = str_(q.search).toLowerCase();
    var peers = karRows.filter(function (r) {
      return r.Status === 'Aktif' && r.Jabatan === JAB_ANGGOTA && r.Divisi === me.Divisi && r.ID_Karyawan !== me.ID_Karyawan;
    }).sort(function (a, b) { return a.Nama < b.Nama ? -1 : 1; });

    var mine = {};
    if (idPeriode) {
      readTable_(SH.PENILAIAN_REKAN).rows.forEach(function (p) {
        if (p.ID_Periode === idPeriode && p.ID_Penilai === me.ID_Karyawan) mine[p.ID_Dinilai] = { ID_Rekan: p.ID_Rekan, Nilai: num_(p.Nilai) };
      });
    }
    var sudah = peers.filter(function (r) { return !!mine[r.ID_Karyawan]; }).length;
    var items = peers.filter(function (r) {
      return !s || (r.ID_Karyawan + ' ' + r.Nama + ' ' + r.NIK).toLowerCase().indexOf(s) > -1;
    }).map(function (r) {
      var o = clean_(r);
      o.Foto = fotoUrl_(r.Foto_ID);
      o.rekan = mine[r.ID_Karyawan] || null;
      return o;
    });
    var res = paginate_(items, q.page, q.limit || 12);
    res.meta = { allowed: true, divisi: me.Divisi, total: peers.length, sudah: sudah };
    return ok_(res);
  } catch (e) {
    return err_(e);
  }
}

// Detail penilaian rekan milik user sendiri (untuk diedit)
function getRekanDetail(token, id) {
  try {
    var user = auth_(token);
    var p = findBy_(readTable_(SH.PENILAIAN_REKAN).rows, 'ID_Rekan', str_(id));
    if (!p) throw new Error('Data penilaian rekan tidak ditemukan.');
    if (user.role !== APP.ROLE_ADMIN && p.ID_Penilai !== user.idKaryawan) throw new Error('Anda tidak memiliki akses ke data ini.');
    var o = clean_(p);
    o.Nilai = num_(p.Nilai);
    try { o.Skor = JSON.parse(p.Skor_JSON || '{}'); } catch (x) { o.Skor = {}; }
    delete o.Skor_JSON;
    return ok_(o);
  } catch (e) {
    return err_(e);
  }
}

function saveRekan(token, d) {
  try {
    var user = auth_(token);
    d = d || {};
    var karRows = readTable_(SH.KARYAWAN).rows;
    var chk = meAnggota_(user, karRows);
    if (!chk.ok) throw new Error(chk.reason);
    var me = chk.me;
    var idPeriode = str_(d.ID_Periode), idDinilai = str_(d.ID_Dinilai), idRekan = str_(d.ID_Rekan);

    var periode = findBy_(getPeriodeList_(), 'ID_Periode', idPeriode);
    if (!periode) throw new Error('Periode tidak ditemukan.');
    if (periode.Status !== 'Aktif') throw new Error('Periode ' + periode.Nama_Periode + ' tidak sedang aktif.');

    var target = findBy_(karRows, 'ID_Karyawan', idDinilai);
    if (!target || target.Status !== 'Aktif') throw new Error('Rekan tidak ditemukan atau tidak aktif.');
    if (target.ID_Karyawan === me.ID_Karyawan) throw new Error('Anda tidak dapat menilai diri sendiri.');
    if (target.Jabatan !== JAB_ANGGOTA || target.Divisi !== me.Divisi) throw new Error(target.Nama + ' bukan rekan Anggota Divisi ' + me.Divisi + '.');

    var kr = getKriteriaRekanList_().filter(function (k) { return k.Status === 'Aktif'; });
    if (!kr.length) throw new Error('Belum ada kriteria penilaian rekan yang aktif.');
    var input = d.skor || {}, skor = {}, total = 0, kurang = [];
    kr.forEach(function (k) {
      var v = parseInt(input[k.ID_Kriteria], 10);
      if (v >= 1 && v <= 5) { skor[k.ID_Kriteria] = v; total += v; }
      else kurang.push(k.Nama_Kriteria);
    });
    if (kurang.length) throw new Error('Skor belum lengkap: ' + kurang.join(', ') + '.');
    var nilai = round_(total / kr.length / 5 * 100, 2);

    var lock = LockService.getScriptLock();
    lock.waitLock(20000);
    var obj;
    try {
      var t = readTable_(SH.PENILAIAN_REKAN);
      var existing = null;
      t.rows.forEach(function (r) {
        if (r.ID_Periode === idPeriode && r.ID_Penilai === me.ID_Karyawan && r.ID_Dinilai === idDinilai) existing = r;
      });
      if (idRekan) {
        obj = findBy_(t.rows, 'ID_Rekan', idRekan);
        if (!obj || obj.ID_Penilai !== me.ID_Karyawan) throw new Error('Data penilaian rekan tidak ditemukan.');
        if (existing && existing.ID_Rekan !== obj.ID_Rekan) throw new Error('Data penilaian rekan ganda terdeteksi.');
      } else {
        if (existing) throw new Error('Anda sudah menilai ' + target.Nama + ' pada periode ini.');
        obj = { ID_Rekan: nextDailyId_(t.rows, 'ID_Rekan', 'PEER'), Tanggal: now_(), Created_At: now_() };
      }
      obj.ID_Periode = idPeriode;
      obj.Divisi = me.Divisi;
      obj.ID_Penilai = me.ID_Karyawan;
      obj.Nama_Penilai = me.Nama;
      obj.ID_Dinilai = target.ID_Karyawan;
      obj.Nama_Dinilai = target.Nama;
      obj.Skor_JSON = JSON.stringify(skor);
      obj.Nilai = nilai.toFixed(2);
      obj.Komentar = str_(d.Komentar);
      obj.Updated_At = now_();
      writeRow_(t, obj);
      SpreadsheetApp.flush();
    } finally {
      lock.releaseLock();
    }
    // Log tanpa nama rekan yang dinilai agar kerahasiaan terjaga
    log_(user, 'mengisi penilaian rekan kerja', '', periode.Nama_Periode);
    return ok_({ ID_Rekan: obj.ID_Rekan, ID_Dinilai: obj.ID_Dinilai, Nilai: nilai }, 'Penilaian rekan tersimpan');
  } catch (e) {
    return err_(e);
  }
}

// Divisi yang boleh dilihat: Admin = semua (''), Penilai = divisinya sendiri
function divisiScope_(user) {
  if (user.role === APP.ROLE_ADMIN) return '';
  var p = profil_(user);
  if (!p.divisi) throw new Error('Akun Anda belum ditautkan ke divisi. Hubungi Admin HR.');
  return p.divisi;
}

function getRekapRekan(token, q) {
  try {
    var user = auth_(token, [APP.ROLE_ADMIN, APP.ROLE_PENILAI]);
    q = q || {};
    var scope = divisiScope_(user);
    var s = str_(q.search).toLowerCase();
    var isAdm = (user.role === APP.ROLE_ADMIN);
    var kmap = {};
    readTable_(SH.KARYAWAN).rows.forEach(function (k) { kmap[k.ID_Karyawan] = k; });
    var agg = {};
    readTable_(SH.PENILAIAN_REKAN).rows.forEach(function (p) {
      if (q.periode && p.ID_Periode !== q.periode) return;
      if (scope && p.Divisi !== scope) return;
      if (q.divisi && p.Divisi !== q.divisi) return;
      var a = agg[p.ID_Dinilai] || (agg[p.ID_Dinilai] = { nama: p.Nama_Dinilai, divisi: p.Divisi, jumlah: 0, sum: 0, raters: {} });
      a.jumlah++;
      a.sum += num_(p.Nilai);
      a.raters[p.ID_Penilai] = true;
    });
    var list = Object.keys(agg).map(function (id) {
      var a = agg[id], k = kmap[id];
      var rata = round_(a.sum / a.jumlah, 2);
      var nPenilai = Object.keys(a.raters).length;
      // Batas minimal penilai: selain Admin HR, nilai disembunyikan dari server (tidak dikirim ke browser)
      var sembunyi = !isAdm && nPenilai < APP.MIN_PEER;
      return {
        ID_Karyawan: id, Nama: k ? k.Nama : a.nama, Jabatan: k ? k.Jabatan : '', Divisi: a.divisi, Foto: k ? fotoUrl_(k.Foto_ID) : '',
        Jumlah: a.jumlah, Penilai_Unik: nPenilai, Tersembunyi: sembunyi,
        Rata: sembunyi ? null : rata, Grade: sembunyi ? '' : gradeOf_(rata)
      };
    }).filter(function (x) {
      return !s || (x.ID_Karyawan + ' ' + x.Nama).toLowerCase().indexOf(s) > -1;
    }).sort(function (a, b) {
      if (a.Tersembunyi !== b.Tersembunyi) return a.Tersembunyi ? 1 : -1;
      return (b.Rata || 0) - (a.Rata || 0);
    });
    var res = paginate_(list, q.page, q.limit);
    res.min = APP.MIN_PEER;
    return ok_(res);
  } catch (e) {
    return err_(e);
  }
}

// Ringkasan nilai rekan untuk 1 karyawan (idPeriode kosong = semua periode)
function getRekanSummary(token, idKaryawan, idPeriode) {
  try {
    var user = auth_(token);
    idKaryawan = str_(idKaryawan);
    idPeriode = str_(idPeriode);
    var karRows = readTable_(SH.KARYAWAN).rows;
    var kar = findBy_(karRows, 'ID_Karyawan', idKaryawan);
    if (!kar) throw new Error('Data karyawan tidak ditemukan.');
    if (user.role !== APP.ROLE_ADMIN && user.idKaryawan !== idKaryawan) {
      if (user.role !== APP.ROLE_PENILAI) throw new Error('Akses ditolak.');
      var me = findBy_(karRows, 'ID_Karyawan', user.idKaryawan);
      if (!me || me.Divisi !== kar.Divisi) throw new Error('Akses ditolak: karyawan bukan anggota divisi Anda.');
    }
    var tampilNama = (user.role === APP.ROLE_ADMIN);
    var knama = {}, kurut = {};
    getKriteriaRekanList_().forEach(function (k) { knama[k.ID_Kriteria] = k.Nama_Kriteria; kurut[k.ID_Kriteria] = k.Urutan; });

    var list = readTable_(SH.PENILAIAN_REKAN).rows.filter(function (p) {
      return p.ID_Dinilai === idKaryawan && (!idPeriode || p.ID_Periode === idPeriode);
    });
    // Hitung penilai unik (1 orang di beberapa periode tetap dihitung 1)
    var unik = {};
    list.forEach(function (p) { unik[p.ID_Penilai] = true; });
    var nPenilai = Object.keys(unik).length;
    if (!tampilNama && list.length && nPenilai < APP.MIN_PEER) {
      // Belum memenuhi batas minimal: hanya kirim jumlah, tanpa nilai/komentar
      return ok_({ ID_Karyawan: idKaryawan, Nama: kar.Nama, Divisi: kar.Divisi, Foto: fotoUrl_(kar.Foto_ID), Jumlah: list.length, Penilai_Unik: nPenilai, Min: APP.MIN_PEER, Tersembunyi: true, Rata: null, Grade: '', PerKriteria: [], Komentar: [], Penilai: [] });
    }
    var sum = 0, per = {};
    list.forEach(function (p) {
      sum += num_(p.Nilai);
      var sk = {};
      try { sk = JSON.parse(p.Skor_JSON || '{}'); } catch (x) { sk = {}; }
      Object.keys(sk).forEach(function (kid) {
        if (!per[kid]) per[kid] = { t: 0, n: 0 };
        per[kid].t += num_(sk[kid]);
        per[kid].n++;
      });
    });
    var rata = list.length ? round_(sum / list.length, 2) : 0;
    var perKriteria = Object.keys(per).sort(function (a, b) { return (kurut[a] || 99) - (kurut[b] || 99); }).map(function (kid) {
      return { Nama: knama[kid] || kid, Rata: round_(per[kid].t / per[kid].n, 2) };
    });
    var komentar = list.filter(function (p) { return !!p.Komentar; })
      .sort(function (a, b) { return toTime_(b.Updated_At) - toTime_(a.Updated_At); })
      .map(function (p) { return { Teks: p.Komentar, Tanggal: String(p.Updated_At || '').substr(0, 10), Penilai: tampilNama ? p.Nama_Penilai : '' }; });
    var penilai = tampilNama ? list.map(function (p) { return { Nama: p.Nama_Penilai, Nilai: num_(p.Nilai) }; }) : [];
    return ok_({ ID_Karyawan: idKaryawan, Nama: kar.Nama, Divisi: kar.Divisi, Foto: fotoUrl_(kar.Foto_ID), Jumlah: list.length, Penilai_Unik: nPenilai, Min: APP.MIN_PEER, Tersembunyi: false, Rata: rata, Grade: list.length ? gradeOf_(rata) : '', PerKriteria: perKriteria, Komentar: komentar, Penilai: penilai });
  } catch (e) {
    return err_(e);
  }
}

// ======================= PARTISIPASI PENILAIAN REKAN =======================
// Hanya menghitung SIAPA yang sudah/belum menilai, tanpa nilai & isi penilaian.

// Periode acuan: idPeriode tertentu, atau periode Aktif jika kosong / 'ALL'
function periodeAcuan_(idPeriode) {
  var list = getPeriodeList_();
  idPeriode = str_(idPeriode);
  if (idPeriode && idPeriode !== 'ALL') return findBy_(list, 'ID_Periode', idPeriode);
  return list.filter(function (p) { return p.Status === 'Aktif'; })[0] || null;
}

// Hitung progres per anggota: { divisi: [ {kar, sudah, target} ] }
function hitungPartisipasi_(idPeriode, scope) {
  var anggota = readTable_(SH.KARYAWAN).rows.filter(function (r) {
    return r.Status === 'Aktif' && r.Jabatan === JAB_ANGGOTA && (!scope || r.Divisi === scope);
  });
  var divOf = {};
  anggota.forEach(function (r) { divOf[r.ID_Karyawan] = r.Divisi; });
  var done = {};
  readTable_(SH.PENILAIAN_REKAN).rows.forEach(function (p) {
    if (p.ID_Periode !== idPeriode) return;
    var dA = divOf[p.ID_Penilai], dB = divOf[p.ID_Dinilai];
    if (!dA || dA !== dB || p.ID_Penilai === p.ID_Dinilai) return; // abaikan data lintas divisi / anggota nonaktif
    if (!done[p.ID_Penilai]) done[p.ID_Penilai] = {};
    done[p.ID_Penilai][p.ID_Dinilai] = true;
  });
  var byDiv = {};
  anggota.forEach(function (r) {
    if (!byDiv[r.Divisi]) byDiv[r.Divisi] = [];
    byDiv[r.Divisi].push(r);
  });
  var out = {};
  Object.keys(byDiv).forEach(function (d) {
    var n = byDiv[d].length;
    out[d] = byDiv[d].map(function (r) {
      return { kar: r, sudah: done[r.ID_Karyawan] ? Object.keys(done[r.ID_Karyawan]).length : 0, target: Math.max(n - 1, 0) };
    });
  });
  return out;
}

function statusPartisipasi_(n, masuk, target) {
  if (n < 2) return 'Tidak Berlaku';
  if (masuk <= 0) return 'Belum Mulai';
  if (masuk >= target) return 'Lengkap';
  return 'Berjalan';
}

// Widget dashboard: progres saling menilai per divisi
function getPartisipasiRekan(token, idPeriode) {
  try {
    var user = auth_(token, [APP.ROLE_ADMIN, APP.ROLE_PENILAI]);
    var scope = divisiScope_(user);
    var per = periodeAcuan_(idPeriode);
    if (!per) return ok_({ periode: null, items: [] });
    var data = hitungPartisipasi_(per.ID_Periode, scope);
    var urutan = scope ? [scope] : DIVISI.slice();
    Object.keys(data).forEach(function (d) { if (urutan.indexOf(d) === -1) urutan.push(d); });
    var items = urutan.map(function (d) {
      var list = data[d] || [];
      var n = list.length, target = n * Math.max(n - 1, 0), masuk = 0, lengkap = 0;
      list.forEach(function (x) { masuk += x.sudah; if (x.target > 0 && x.sudah >= x.target) lengkap++; });
      return {
        divisi: d, anggota: n, lengkap: lengkap, masuk: masuk, target: target,
        persen: target ? Math.min(100, Math.round(masuk / target * 100)) : 0,
        status: statusPartisipasi_(n, masuk, target)
      };
    });
    return ok_({ periode: { id: per.ID_Periode, nama: per.Nama_Periode, status: per.Status }, items: items });
  } catch (e) {
    return err_(e);
  }
}

// Detail per anggota satu divisi (siapa yang perlu diingatkan)
function getPartisipasiDetail(token, divisi, idPeriode) {
  try {
    var user = auth_(token, [APP.ROLE_ADMIN, APP.ROLE_PENILAI]);
    var scope = divisiScope_(user);
    divisi = str_(divisi);
    if (scope && divisi !== scope) throw new Error('Akses ditolak: Anda hanya dapat melihat divisi ' + scope + '.');
    var per = periodeAcuan_(idPeriode);
    if (!per) throw new Error('Tidak ada periode aktif.');
    var list = (hitungPartisipasi_(per.ID_Periode, divisi)[divisi] || []).map(function (x) {
      return {
        ID_Karyawan: x.kar.ID_Karyawan, Nama: x.kar.Nama, Foto: fotoUrl_(x.kar.Foto_ID), Sudah: x.sudah, Target: x.target,
        Status: x.target === 0 ? 'Tidak Berlaku' : (x.sudah >= x.target ? 'Lengkap' : (x.sudah > 0 ? 'Berjalan' : 'Belum Mulai'))
      };
    }).sort(function (a, b) {
      var ra = a.Target ? a.Sudah / a.Target : 1, rb = b.Target ? b.Sudah / b.Target : 1;
      return ra - rb || (a.Nama < b.Nama ? -1 : 1);
    });
    return ok_({ divisi: divisi, periode: per.Nama_Periode, anggota: list });
  } catch (e) {
    return err_(e);
  }
}

// ======================= FOTO PROFIL (Google Drive) =======================
// Folder penyimpanan foto (dibuat otomatis, ID disimpan di Script Properties)
function fotoFolder_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('FOTO_FOLDER_ID');
  if (id) {
    try {
      var f = DriveApp.getFolderById(id);
      if (!f.isTrashed()) return f;
    } catch (e) { /* folder terhapus -> buat ulang */ }
  }
  var it = DriveApp.getFoldersByName(APP.FOTO_FOLDER);
  var folder = it.hasNext() ? it.next() : DriveApp.createFolder(APP.FOTO_FOLDER);
  props.setProperty('FOTO_FOLDER_ID', folder.getId());
  return folder;
}

// Tentukan baris yang menyimpan foto: Karyawan (jika tertaut) atau Users (akun tanpa karyawan)
function fotoTarget_(user, idKaryawan) {
  var t, row, key, nama;
  if (idKaryawan && idKaryawan !== user.idKaryawan) {
    if (user.role !== APP.ROLE_ADMIN) throw new Error('Hanya Admin HR yang dapat mengubah foto karyawan lain.');
  } else {
    idKaryawan = user.idKaryawan || '';
  }
  if (idKaryawan) {
    t = readTable_(SH.KARYAWAN);
    row = findBy_(t.rows, 'ID_Karyawan', idKaryawan);
    if (!row) throw new Error('Data karyawan tidak ditemukan.');
    key = idKaryawan;
    nama = row.Nama;
  } else {
    t = readTable_(SH.USERS);
    row = findBy_(t.rows, 'Username', user.username);
    if (!row) throw new Error('User tidak ditemukan.');
    key = 'USR-' + user.username;
    nama = row.Nama;
  }
  if (t.headers.indexOf('Foto_ID') === -1) throw new Error('Kolom Foto_ID belum ada di sheet ' + t.sheet.getName() + '. Jalankan setupDatabase() sekali lagi.');
  return { table: t, row: row, key: key, nama: nama, idKaryawan: idKaryawan, self: idKaryawan === (user.idKaryawan || '') };
}

function buangFotoLama_(id) {
  if (!id) return;
  try { DriveApp.getFileById(id).setTrashed(true); } catch (e) { /* file sudah tidak ada */ }
}

// Upload foto (dataUrl base64 hasil kompres di browser). idKaryawan kosong = foto sendiri.
function uploadFoto(token, idKaryawan, dataUrl) {
  try {
    var user = auth_(token);
    idKaryawan = str_(idKaryawan);
    var m = String(dataUrl || '').match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+\/=]+)$/);
    if (!m) throw new Error('Format foto tidak valid. Gunakan JPG, PNG, atau WEBP.');
    var bytes = Utilities.base64Decode(m[2]);
    if (!bytes.length) throw new Error('File foto kosong.');
    if (bytes.length > APP.FOTO_MAX_BYTES) throw new Error('Ukuran foto terlalu besar (maks. 1,5 MB setelah dikompres).');
    var ext = m[1] === 'image/png' ? 'png' : (m[1] === 'image/webp' ? 'webp' : 'jpg');

    var lock = LockService.getScriptLock();
    lock.waitLock(20000);
    var tg, fileId, oldId, catatan = '';
    try {
      tg = fotoTarget_(user, idKaryawan);
      var nama = 'FOTO-' + tg.key + '-' + Utilities.formatDate(new Date(), APP.TZ, 'yyyyMMdd-HHmmss') + '.' + ext;
      var file = fotoFolder_().createFile(Utilities.newBlob(bytes, m[1], nama));
      try {
        file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
      } catch (x) {
        catatan = ' Catatan: kebijakan Google Workspace membatasi berbagi link, foto mungkin hanya tampil untuk akun di domain Anda.';
      }
      fileId = file.getId();
      oldId = tg.row.Foto_ID;
      tg.row.Foto_ID = fileId;
      if (tg.idKaryawan) tg.row.Updated_At = now_();
      writeRow_(tg.table, tg.row);
      SpreadsheetApp.flush();
    } finally {
      lock.releaseLock();
    }
    buangFotoLama_(oldId);
    bumpDash_();
    log_(user, tg.self ? 'memperbarui foto profil' : 'mengubah foto profil karyawan', tg.self ? '' : tg.nama, '');
    return ok_({ Foto_ID: fileId, Foto: fotoUrl_(fileId), ID_Karyawan: tg.idKaryawan, self: tg.self }, 'Foto profil tersimpan.' + catatan);
  } catch (e) {
    return err_(e);
  }
}

function hapusFoto(token, idKaryawan) {
  try {
    var user = auth_(token);
    idKaryawan = str_(idKaryawan);
    var lock = LockService.getScriptLock();
    lock.waitLock(20000);
    var tg, oldId;
    try {
      tg = fotoTarget_(user, idKaryawan);
      oldId = tg.row.Foto_ID;
      if (!oldId) throw new Error('Belum ada foto profil untuk dihapus.');
      tg.row.Foto_ID = '';
      if (tg.idKaryawan) tg.row.Updated_At = now_();
      writeRow_(tg.table, tg.row);
      SpreadsheetApp.flush();
    } finally {
      lock.releaseLock();
    }
    buangFotoLama_(oldId);
    bumpDash_();
    log_(user, tg.self ? 'menghapus foto profil' : 'menghapus foto profil karyawan', tg.self ? '' : tg.nama, '');
    return ok_({ Foto_ID: '', Foto: '', ID_Karyawan: tg.idKaryawan, self: tg.self }, 'Foto profil dihapus.');
  } catch (e) {
    return err_(e);
  }
}
