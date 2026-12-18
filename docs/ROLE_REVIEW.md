# OSTDA: Tinjauan per Peran dan Serah-Terima (v0.3.2)

Dibuat 2026-12-18. Isi: status tiap peran, temuan nyata dari kode, dan tugas berikutnya. Bagian terakhir berisi prompt untuk melanjutkan di akun/obrolan lain.

**Konteks proyek.** Aplikasi penilaian kinerja pengurus (pesantren: peran admin, pembina, pengurus). Backend NestJS + PostgreSQL sudah ada (v0.3.x). App mobile (Flutter) belum ada di paket ini; `docs/TEST_PLAN.md` bagian C dan `SECURITY.md` merujuknya. Migrasi data dari web lama (Firestore) baru berupa catatan di akhir `ostda_schema.sql`.

**Verifikasi v0.3.2 (2026-12-18).** `smoke.mjs` dijalankan penuh terhadap PostgreSQL 16 lokal: **96 lulus, 0 gagal** (tanpa `SMOKE_SLOW`). Jalur migrasi dari skema lama (`ostda_schema_1.sql`) lewat 002, 003, 004 diuji, termasuk diulang. `backup.sh daily` dan `restore-test` diuji. **Belum diuji:** app Flutter (tidak dikompilasi di sini), `SMOKE_SLOW=1`, HTTPS/Nginx.

## Kemajuan (perkiraan, menuju uji coba terbatas / MVP)
Persentase adalah penilaian saya atas isi paket, bukan pengukuran. "MVP" = Admin menilai dari app, pembina dan pengurus melihat rekap, data master bisa diurus dari app, berjalan di server HTTPS dengan cadangan.

| Peran | % | Sisa utama |
|---|---|---|
| Product Manager | 70 | Ambang "perlu pembinaan", cakupan rilis kedua (ekspor, pengingat, grafik) |
| Architect | 80 | Satukan aturan "nilai yang dihitung" jadi satu view dasar; ADR |
| Designer | 45 | Belum ada wireframe; UI di app belum diuji pakai oleh pengguna asli |
| Mobile | 80 | Layar Kelola Data dan Kelola Akun sudah ditulis (v0.3.0 app) tetapi **belum dikompilasi dan belum diuji di perangkat** (tidak ada Flutter di lingkungan kerja); jalankan `flutter analyze` dulu dan perbaiki bila ada galat; ekspor, pengingat, grafik belum |
| Backend | 90 | `/health`, ganti peran, log terstruktur |
| Database | 85 | Alat migrasi, kebijakan arsip audit |
| QA | 55 | Tanpa CI, tanpa uji app, tanpa uji unit |
| Security | 80 | Kunci per username, 2FA admin (opsional), `npm audit` rutin |
| DevOps | 30 | Cadangan sudah ada; Dockerfile, Caddy/HTTPS, CI belum |
| Migrasi data Firestore | 5 | Skrip belum ditulis (hanya catatan di skema) |
| **Rata-rata kasar** | **sekitar 63 dari 100** | Jalur tercepat ke uji coba: kompilasi dan uji app di HP, Docker + HTTPS, lalu migrasi data satu bagian |

---

## 1. Product Manager
**Status:** Aturan inti jelas: nilai 0-10 per tugas per tanggal, izin/pulang/sakit tidak dihitung, tiga peran, konflik antar-HP Admin.
**Temuan**
- Admin tunggal yang menilai semua orang adalah titik rawan proses; pembina hanya melihat. Belum ada alur "pembina memberi catatan".
- Belum ada batas tanggal lampau untuk Admin (SECURITY.md menyebutnya sebagai keputusan terbuka).
- Daftar "perlu pembinaan" hanya berupa rata-rata terendah per tugas; belum ada ambang (mis. < 6) atau tren antar-bulan.
**Tugas berikutnya**
1. Putuskan batas edit tanggal lampau (usul: 7 hari, lewat itu hanya dengan alasan tercatat).
2. Putuskan ambang "perlu pembinaan" dan apakah ada ranking antar-bagian.
3. Tetapkan MVP app: Hari Ini (admin), Rekap (pembina), Rekap Saya (pengurus), Kelola Data. Ekspor PDF/Excel dan pengingat bisa rilis kedua.

## 2. Architect
**Status:** Monolit NestJS + Postgres, JWT 15 menit + refresh berputar, offline-first lewat `clientOpId`/`baseVersion`. Cocok untuk skala satu lembaga.
**Temuan**
- Riwayat bagian ikut berpindah: `v_section_monthly` menggabungkan dengan `members.section_id` saat ini. Memindahkan pengurus ke bagian lain mengubah rata-rata bulan lalu kedua bagian. Perlu keputusan: simpan `section_id` pada `scores` saat dinilai, atau tabel riwayat penempatan.
- Perhitungan rekap tersebar di tiga view plus SQL di `reports.ts`; aturan "izin tidak dihitung" diulang empat kali. Satu perubahan aturan berarti empat tempat diubah.
- Peran ada di token, jadi perubahan peran baru berlaku setelah 15 menit (sudah didokumentasikan).
**Tugas berikutnya**
1. Putuskan soal riwayat bagian di atas sebelum migrasi data lama (setelah data masuk, sulit diperbaiki).
2. Satukan aturan "nilai yang dihitung" menjadi satu view dasar (`v_counted_scores`) yang dipakai view lain dan `reports.ts`.
3. Tulis ADR singkat: mengapa offline-first, mengapa last-write-wins untuk izin tetapi versi untuk nilai.

## 3. Designer (UX)
**Status:** Belum ada desain di paket ini. API sudah memberi petunjuk perilaku layar.
**Temuan**
- Kartu konflik ("Diubah oleh X menjadi N. Ganti?") dan ikon antrean offline adalah dua pola UI paling kritis.
- Pengurus hanya melihat; pembina hanya melihat. Tombol ubah harus tidak ada, bukan hanya nonaktif.
**Tugas berikutnya**
1. Wireframe 6 layar: Login, Hari Ini (Admin), Hari Ini (Pengurus, baca saja), Rekap (harian/bulanan/per tugas), Kelola Data, Kelola Akun.
2. Rancang input nilai 0-10 yang cepat dengan satu tangan (papan angka besar), karena Admin menilai banyak tugas berturut-turut.
3. Rancang status: offline, antrean n operasi, gagal kirim, sesi habis (skenario M6).
4. Bahasa Indonesia, ukuran huruf besar, kontras tinggi (pemakai mungkin bukan pengguna mahir).

## 4. Mobile (Flutter)
**Status:** Belum dibangun.
**Kontrak yang harus dipatuhi app**
- Simpan token di `flutter_secure_storage`. Refresh otomatis saat 401; kirim ulang permintaan sekali.
- Antrean offline: tiap operasi menyimpan `clientOpId` (uuid v4) dibuat saat operasi dibuat, bukan saat dikirim. Kirim lewat `POST /sync` (maks 200 operasi), baca hasil per operasi.
- `baseVersion` diambil dari `version` pada `GET /day`. Respons `conflict:true` ditampilkan sebagai kartu, jangan dikirim ulang otomatis; `force:true` hanya setelah Admin memilih "Ganti".
- Tanggal "hari ini" mengikuti WIB, bukan zona HP.
- Sesi habis dengan antrean tersisa: ikuti skenario M6 di TEST_PLAN.
**Tugas berikutnya:** kerangka proyek (state management, lapisan data dengan antrean SQLite/Drift), lalu layar Hari Ini dan sinkronisasi dulu; baru rekap dan kelola data.

## 5. Backend
**Status:** Lengkap untuk lingkup yang ada. Guard global, zod, transaksi + audit, kunci advisory per tugas/tanggal.
**Temuan**
- (Diperbaiki di 0.3.1) Dua kiriman ulang dengan `clientOpId` sama yang tiba bersamaan bisa menabrak `UNIQUE(client_op_id)` dan menjadi galat 500; sekarang dibalas sebagai duplikat.
- `PATCH /users/:id` tidak bisa mengubah peran; mengganti peran harus lewat SQL.
- Tidak ada endpoint kesehatan (`GET /health`) untuk pemantauan dan Docker healthcheck.
- `deleteScore` tidak memakai kunci advisory seperti `setScore`; tabrakan sangat kecil kemungkinannya, tetapi tidak konsisten.
- `GET /master` memuat semuanya sekaligus; aman untuk ratusan pengurus, perlu dipikirkan bila lebih.
- `sync` memproses berurutan dan tiap operasi satu transaksi; 200 operasi = 200 transaksi. Cukup untuk saat ini.
**Tugas berikutnya:** tambah `GET /health` (publik, cek `SELECT 1`); endpoint ganti peran dengan aturan "minimal satu Admin"; log terstruktur dengan request id; kunci advisory pada `deleteScore`.

## 6. Database
**Status:** Skema rapi: UUID, enum, CHECK, indeks parsial, soft delete, audit dalam transaksi.
**Temuan**
- (Diperbaiki di 0.3.1, `migrations/003`) Tidak ada indeks pada `refresh_tokens.user_id`; setiap pencabutan sesi memindai seluruh tabel. Ditambah juga indeks `expires_at` dan `audit_logs.actor_id`.
- `refresh_tokens` tidak pernah dibersihkan. Jadwalkan penghapusan token kedaluwarsa (perintah ada di migrasi 003).
- Tidak ada `001_*.sql`: migrasi dimulai dari 002 dan skema penuh ada di `ostda_schema.sql`. Tidak ada alat migrasi, jadi urutan dijalankan manual.
- `scores.member_id` disalin dari `tasks`; tidak ada constraint yang menjaga keduanya konsisten bila tugas dipindah pengurus (saat ini tugas tidak bisa dipindah lewat API, jadi aman).
- `audit_logs` akan terus tumbuh; tentukan kebijakan arsip (mis. > 2 tahun).
**Tugas berikutnya:** pilih alat migrasi (mis. `node-pg-migrate`) atau tetap berkas manual bernomor yang konsisten; skrip migrasi Firestore sesuai catatan di skema, dengan verifikasi selisih rata-rata = 0.

## 7. QA
**Status:** `smoke.mjs` mencakup alur utama, termasuk balapan rotasi token. TEST_PLAN memuat uji manual S1-S4 dan M1-M10.
**Temuan**
- Uji otomatis hanya berjalan terhadap server hidup + database dev; tidak ada uji unit dan tidak ada CI.
- Tidak ada uji untuk: dua kiriman `clientOpId` bersamaan (perbaikan 0.3.1), pembina/pengurus mencoba endpoint admin (403), tanggal masa depan ditolak, `sync` dengan campuran operasi sah dan gagal, perpindahan bagian dan efeknya pada rekap.
**Tugas berikutnya:** tambahkan kasus-kasus di atas ke `smoke.mjs`; jalankan penuh dengan `SMOKE_SLOW=1`; siapkan CI (GitHub Actions + service Postgres) yang menjalankan skema, API, lalu smoke.

## 8. Security
**Status:** Kontrol dasar baik (argon2id, rotasi refresh + deteksi pemakaian ulang, guard global, helmet, CORS tertutup, audit).
**Temuan**
- Batasan yang sudah diketahui di SECURITY.md tetap berlaku: token akses tak bisa dicabut 15 menit, pembatas login per IP, tanpa 2FA.
- Pembatas login hanya per IP. Pertimbangkan penghitung gagal-login per username (kunci sementara) agar serangan dari banyak IP tertahan.
- JWT tidak memakai `iss`/`aud`; risiko rendah selama satu API dan satu rahasia.
- Tidak ada kebijakan kekuatan password selain panjang minimal 8.
- Admin tanpa batas edit tanggal lampau = risiko manipulasi nilai (tercatat di audit, tetapi bukan pencegahan).
**Tugas berikutnya:** kunci per username, 2FA (TOTP) opsional untuk Admin, batas tanggal lampau (lihat PM), `npm audit` rutin, pemindaian rahasia di git.

## 9. DevOps
**Status:** Belum ada Dockerfile, CI, maupun skrip cadangan; hanya instruksi manual di README/SECURITY.
**Tugas berikutnya**
1. `Dockerfile` multi-stage + `docker-compose.yml` (api, postgres, Caddy dengan HTTPS otomatis, `TRUST_PROXY=1`).
2. Cron `pg_dump` harian + penyimpanan di luar server + uji pemulihan terjadwal (skenario S4).
3. Cron pembersihan `refresh_tokens` kedaluwarsa.
4. CI: `npm ci`, `tsc --noEmit`, jalankan Postgres service, smoke test.
5. Pemantauan: `GET /health` + uptime check; peringatan bila disk/DB hampir penuh.

## 10. Tech Lead
**Keputusan**
1. ~~Riwayat bagian saat pengurus pindah~~ **Diputuskan (diserahkan ke Claude):** simpan bagian pada tiap nilai (`scores.section_id`). Nilai lama diisi dengan bagian pengurus saat ini.
2. ~~Batas edit tanggal lampau~~ **Diputuskan (disetujui pengguna):** 7 hari, dapat diatur lewat `EDIT_WINDOW_DAYS`.
3. Alat migrasi database: **belum diputuskan.** Sementara pakai berkas bernomor manual (002, 003, 004, ...), semuanya idempoten.
**Urutan kerja yang disarankan**
1. Jalankan `smoke` pada v0.3.1; bila hijau, tandai rilis.
2. Putuskan tiga hal di atas; ubah skema bila perlu (v0.4).
3. Tambah `/health`, ganti peran, dan kasus uji baru.
4. Wireframe, lalu kerangka app + antrean offline.
5. Dockerfile + CI + cadangan.
6. Migrasi data Firestore dengan verifikasi, baru uji coba dengan pengguna nyata (1 bagian dulu).
**Risiko utama:** migrasi memakai kunci berbasis urutan array di web lama; kesalahan urutan menggeser semua nilai. Verifikasi selisih rata-rata = 0 tiap orang sebelum web lama dimatikan.

---

## Perubahan di v0.3.2
- `migrations/004_section_snapshot.sql`, `scores.section_id`, `v_section_monthly` memakai bagian saat dinilai (skema utama ikut diperbarui). Skrip migrasi Firestore nanti **wajib** mengisi `section_id`.
- Batas edit tanggal lampau (`EDIT_WINDOW_DAYS`, bawaan 7) pada nilai, izin, dan hapus nilai.
- `scripts/backup.sh` dan `docs/BACKUP.md`.
- Smoke test +7 kasus (batas edit, riwayat bagian); total 96.
- Catatan: `ostda_schema_1.sql` yang Anda unggah adalah skema LAMA (tanpa perbaikan `v_section_monthly`); jangan dipakai untuk database baru.

## Build tanpa Flutter lokal (v0.3.4)
Pengguna tidak memasang Flutter, dan lingkungan kerja Claude tidak bisa memasangnya (unduhan SDK diblokir). Ditambahkan `ostda-app/.github/workflows/android.yml` + `ostda-app/docs/BUILD_TANPA_FLUTTER.md`: GitHub Actions menjalankan `flutter analyze` dan membangun APK. **Langkah berikutnya: pengguna menjalankannya lalu mengirim hasil analisis (bila merah) untuk diperbaiki.** Workflow belum pernah dijalankan; bila gagal di langkah penyiapan, periksa dulu langkah itu.

## Perubahan app v0.3.0
- `lib/manage_screens.dart` baru: Kelola Data (bagian > pengurus > tugas: tambah, ubah, pindah bagian, atur urutan, nonaktifkan/aktifkan, tampilkan yang nonaktif) dan Kelola Akun (daftar akun, ganti password, nonaktifkan/aktifkan, buat akun).
- `state.dart`: `editWindowDays` (`--dart-define=EDIT_WINDOW_DAYS`), `canEdit`, dan metode `loadMaster/loadUsers/addSection/.../editUser`.
- `ui.dart`: kontrol menilai/izin/hapus hanya muncul bila `canEdit`; banner "hanya bisa dilihat" untuk tanggal di luar batas; menu Lainnya memuat Kelola Data dan Kelola Akun.
- **Risiko yang diketahui:** kode ditulis tanpa kompilator. Jika `flutter analyze` mengeluh, kemungkinan besar soal tipe kecil (mis. `DropdownButtonFormField.value` di Flutter terbaru) dan mudah diperbaiki.

## Temuan dari app Flutter (`ostda-app`, v0.2.0, sebelum perubahan di atas)
- Sudah ada: login, token aman + refresh tunggal, antrean offline dengan `clientOpId` dan `baseVersion`, kartu konflik, Hari Ini, Rekap (harian/mingguan/bulanan/per tugas), Statistik, Profil, Riwayat, Buat Akun.
- README app masih menyebut API belum punya endpoint data master; itu sudah ada di API (`/master`, `/sections`, `/members`, `/tasks`, `/users/:id`). Layar Kelola Data (skenario M7) dan Kelola Akun (M8) tinggal dibuat.
- Respons 400 "tanggal terlalu lama" dari `/sync` akan membuang operasi tersebut; app menampilkan pesan merah (perilaku yang sudah ada), tetapi sebaiknya pemilih tanggal Admin dibatasi 7 hari ke belakang.

## Perubahan di v0.3.1
- `migrations/003_indexes_and_cleanup.sql` dan indeks yang sama di `ostda_schema.sql`.
- `src/scores.ts`: `setScore` menangani tabrakan `client_op_id` bersamaan sebagai duplikat.
- `package.json` versi 0.3.1.
- Dokumen ini.

## Melanjutkan di akun lain
Unggah `ostda-handoff-v0_3_4.zip` (berisi `ostda-api` dan `ostda-app`) ke obrolan baru, lalu kirim:

> Ini proyek OSTDA API (lihat `docs/ROLE_REVIEW.md`). Lanjutkan dengan pola peran: product manager, architect, designer, mobile, backend, database, qa, security, devops, tech lead. Posisi terakhir: v0.3.2, smoke 96 lulus; lihat tabel Kemajuan. Lanjutkan dari kompilasi dan uji app (`flutter analyze`, skenario M1-M8 di TEST_PLAN), lalu Docker + HTTPS. Jawab dalam bahasa Indonesia, dan sebelum limit habis, kemas hasilnya sebagai zip baru dengan dokumen serah-terima yang diperbarui.
