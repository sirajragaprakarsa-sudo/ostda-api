# Keamanan OSTDA API

Dokumen ini menjelaskan apa yang sudah dilindungi, apa yang belum, dan langkah yang harus Anda lakukan saat memasang.

## Kontrol yang sudah ada
| Area | Kontrol |
|---|---|
| Password | Disimpan sebagai hash argon2id. Minimal 8 karakter. Tidak pernah masuk audit atau log. |
| Login | Dibatasi per IP (bawaan 5/menit, `LOGIN_LIMIT`). Pesan galat sama untuk username salah dan password salah; waktu respons disamakan. |
| Token | Token akses 15 menit. Refresh token acak 48 byte, disimpan sebagai hash SHA-256, berlaku 30 hari, diputar tiap dipakai. |
| Pemakaian ulang token | Refresh token lama yang dipakai lagi lebih dari 10 detik setelah diputar mencabut semua sesi akun itu. Pemakaian ulang dalam 10 detik (balasan hilang di jaringan lemah) hanya ditolak. Pemutaran bersifat atomik. |
| Hak akses | Dicek di server pada setiap endpoint (guard global; endpoint tanpa `@Public()` wajib login, `@Roles()` membatasi peran). Pengurus hanya melihat datanya sendiri. |
| Akun | Ganti password atau nonaktifkan akun mencabut semua sesinya. Menonaktifkan pengurus ikut menonaktifkan akunnya. Tidak bisa menonaktifkan akun sendiri. Harus selalu ada minimal satu Admin aktif. |
| Data | Tidak ada hapus permanen untuk data master dan nilai (nonaktif / soft delete). Semua perubahan tercatat di `audit_logs` dalam transaksi yang sama. |
| Input | Semua input divalidasi dengan zod. Query memakai parameter (bukan penggabungan string). |
| HTTP | `helmet` aktif. CORS tertutup kecuali `ALLOWED_ORIGINS` diisi. |

## Yang harus Anda lakukan saat memasang
1. **HTTPS wajib.** Pasang di belakang Nginx/Caddy dengan sertifikat, dan isi `TRUST_PROXY=1` supaya pembatas login membaca IP klien yang benar.
2. `JWT_SECRET` acak minimal 32 karakter (`openssl rand -hex 32`); jangan dibagikan dan jangan masuk git.
3. Akun Admin bersandi kuat. Ganti password awal dari contoh README.
4. Pakai pengguna database khusus aplikasi (bukan superuser) dan port database tidak terbuka ke internet.
5. Cadangan database terjadwal dan uji pemulihannya: `scripts/backup.sh`, lihat `docs/BACKUP.md`.
6. `LOGIN_LIMIT` hanya dinaikkan untuk smoke test; kembalikan ke 5 di produksi.
7. Jangan menjalankan `scripts/smoke.mjs` pada database produksi (skrip membuat data uji).

## Batasan yang diketahui
- **Token akses 15 menit tidak bisa dicabut.** Akun yang dinonaktifkan, diganti password, atau diubah perannya tetap bisa memakai token akses lamanya sampai 15 menit.
- Pembatas login per IP, bukan per username. Banyak pengguna di satu jaringan (NAT) berbagi jatah; penyerang dengan banyak IP tidak terhambat. Kata sandi kuat dan pemantauan log menutupi ini.
- Tidak ada autentikasi dua faktor.
- Admin hanya bisa mengubah sampai `EDIT_WINDOW_DAYS` (bawaan 7) hari ke belakang. Mengubah data lebih lama harus lewat SQL langsung oleh pengelola server (tidak tercatat di audit API). Operasi offline yang baru terkirim setelah lewat batas ditolak.
- Idempotensi `clientOpId`: setelah nilai ditimpa, id operasi lama tidak lagi dikenali.
- Antrean offline di HP disimpan lokal dan tidak dienkripsi terpisah; token disimpan di penyimpanan aman sistem (`flutter_secure_storage`).

## Jika akun atau token dicurigai bocor
1. Ganti password akun lewat `PATCH /users/:id` (otomatis mencabut sesinya).
2. Cabut semua sesi semua akun: `UPDATE refresh_tokens SET revoked_at=now() WHERE revoked_at IS NULL;`
3. Jika `JWT_SECRET` bocor: ganti nilainya dan restart API (semua token akses langsung tidak berlaku).
4. Periksa `GET /audit` untuk perubahan yang tidak dikenal.
