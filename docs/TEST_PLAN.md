# Rencana Uji OSTDA

## A. Otomatis (API): `scripts/smoke.mjs`
Jalankan API dengan `LOGIN_LIMIT=50 npm run dev` pada database dev, lalu:
`SMOKE_ADMIN_USER=alif SMOKE_ADMIN_PASS=... node scripts/smoke.mjs` (tambah `SMOKE_SLOW=1` untuk uji deteksi pemakaian ulang token, +11 detik).
Hasil yang diharapkan: semua baris `ok`, akhir `N lulus, 0 gagal`, kode keluar 0.

Cakupan: login dan akses, data master (CRUD, urutan, nonaktif), akun dan peran, penilaian, konflik versi, idempotensi `clientOpId`, izin penuh dan per tugas, batas edit 7 hari, riwayat bagian saat pengurus pindah, rekap harian/bulanan/per tugas/pengurus (termasuk rata-rata bagian = rata-rata anggota), hapus nilai, sync offline, audit, rotasi refresh token (termasuk balapan paralel), reset password mencabut sesi, minimal satu Admin aktif.

## B. Manual (API)
| No | Langkah | Hasil yang diharapkan |
|---|---|---|
| S1 | Dua HP Admin membuka tanggal yang sama; HP 1 menilai 8; HP 2 (belum menyegarkan) menilai 6 | HP 2 mendapat kartu konflik "Biarkan" atau "Ganti"; nilai di server tetap 8 sampai HP 2 memilih "Ganti" |
| S2 | Dua Admin menonaktifkan satu sama lain pada saat hampir bersamaan (dua terminal `curl`) | Salah satu ditolak; selalu ada minimal satu Admin aktif |
| S3 | Di belakang Nginx tanpa `TRUST_PROXY`, lalu dengan `TRUST_PROXY=1`, dari dua IP berbeda gagal login 6 kali | Tanpa pengaturan: kedua IP berbagi jatah; dengan pengaturan: jatah terpisah per IP |
| S4 | `scripts/backup.sh daily`, lalu `scripts/backup.sh restore-test` ke database kosong, jalankan API di atasnya | Jumlah baris sama; login dan rekap bulan lalu sama dengan sebelum cadangan |
| S5 | Pindahkan pengurus yang sudah punya nilai ke bagian lain (app/API) | Rekap bulan lalu bagian lama dan baru tidak berubah (otomatis diuji di smoke) |

## C. Manual (app); berlaku setelah sisi app dibangun
| No | Langkah | Hasil yang diharapkan |
|---|---|---|
| M1 | Admin menilai tanpa sinyal, lalu sinyal kembali | Nilai tersimpan di HP, ikon awan menunjukkan antrean, terkirim otomatis |
| M2 | Pengurus login, buka Hari Ini | Hanya tugas miliknya, tanpa tombol menilai |
| M3 | Pembina buka Rekap Harian/Mingguan/Bulanan/Per Tugas | Data tampil, tidak ada tombol ubah |
| M4 | Admin hapus nilai tanpa sinyal | Pesan butuh koneksi, nilai tidak berubah |
| M5 | Admin keluar manual saat ada antrean | Dialog peringatan; antrean dibuang jika dikonfirmasi |
| M6 | Sesi habis: A punya antrean offline; Admin lain mengganti password A (mencabut sesinya); A menutup lalu membuka app | App ke layar login dengan pesan antrean tersimpan; login ulang akun yang sama (password baru) mengirim antrean; login akun lain membuangnya |
| M7 | Kelola Data: tambah bagian, pengurus, tugas; ubah urutan; nonaktifkan | Perubahan tampil di Hari Ini; nilai lama tetap di rekap |
| M8 | Kelola Akun: reset password pengurus | Pengurus harus login ulang dengan password baru |
| M9 | Ekspor PDF dan Excel dari rekap | Berkas terbuka dan angkanya sama dengan layar |
| M10 | Pengingat: aktifkan di Pengaturan | Notifikasi muncul pada jam yang benar (WIB), termasuk setelah HP dihidupkan ulang |
