// Smoke test API OSTDA. Node 18+. Server harus berjalan dan memakai database DEV (skrip ini membuat data uji).
// Pakai:
//   LOGIN_LIMIT=50 npm run dev            (server; skrip ini login ±8x per menit)
//   SMOKE_ADMIN_USER=alif SMOKE_ADMIN_PASS=... [API_URL=http://localhost:3000] [SMOKE_SLOW=1] node scripts/smoke.mjs
// SMOKE_SLOW=1 menambah satu uji yang menunggu 11 detik (deteksi pemakaian ulang refresh token).
import { randomUUID } from 'node:crypto';

const API = process.env.API_URL || 'http://localhost:3000';
const ADMIN = process.env.SMOKE_ADMIN_USER;
const PASS = process.env.SMOKE_ADMIN_PASS;
if (!ADMIN || !PASS) { console.error('Isi SMOKE_ADMIN_USER dan SMOKE_ADMIN_PASS.'); process.exit(2); }

let pass = 0, fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ok    ' + name); }
  else { fail++; console.log('  GAGAL ' + name + (extra !== undefined ? '  ' + JSON.stringify(extra) : '')); }
};
const summary = () => console.log(`\n${pass} lulus, ${fail} gagal`);
const must = (cond, msg) => { if (!cond) { console.error('BERHENTI: ' + msg); summary(); process.exit(1); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function call(method, path, body, token) {
  const r = await fetch(API + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const t = await r.text(); let j = null;
  try { j = t ? JSON.parse(t) : null; } catch { /* bukan JSON */ }
  return { s: r.status, j };
}

const sfx = Date.now().toString(36);
const wib = (d = new Date()) => d.toLocaleDateString('sv-SE', { timeZone: 'Asia/Jakarta' });
const today = wib();
const future = wib(new Date(Date.now() + 2 * 86400_000));
const month = today.slice(0, 7);
const PW = 'Rahasia12345', PW2 = 'BaruPass12345';
const pu = 'ujip' + sfx, bu = 'ujib' + sfx, au = 'ujia' + sfx;

console.log('== Login dan akses dasar');
const a = await call('POST', '/auth/login', { username: ADMIN, password: PASS });
ok('login admin', a.s === 200 && !!a.j?.accessToken, a.s);
must(a.s === 200, 'login admin gagal; cek SMOKE_ADMIN_USER/PASS dan LOGIN_LIMIT');
const AT = a.j.accessToken;
const meA = (await call('GET', '/me', undefined, AT)).j;
ok('/me = admin', meA?.role === 'admin');
ok('password salah ditolak', (await call('POST', '/auth/login', { username: ADMIN, password: 'salah-' + sfx })).s === 401);
ok('tanpa token ditolak', (await call('GET', '/master')).s === 401);

console.log('== Data master');
const sec = await call('POST', '/sections', { name: 'Uji ' + sfx }, AT);
ok('buat bagian', sec.s === 201 && !!sec.j?.id, sec);
must(sec.j?.id, 'bagian gagal dibuat');
ok('nama bagian ganda -> 409', (await call('POST', '/sections', { name: 'Uji ' + sfx }, AT)).s === 409);
const mem = await call('POST', '/members', { sectionId: sec.j.id, fullName: 'Pengurus Uji ' + sfx }, AT);
ok('buat pengurus', mem.s === 201 && !!mem.j?.id, mem);
must(mem.j?.id, 'pengurus gagal dibuat');
const t1 = await call('POST', '/tasks', { memberId: mem.j.id, title: 'Tugas 1', timeText: '13:00-15:00' }, AT);
const t2 = await call('POST', '/tasks', { memberId: mem.j.id, title: 'Tugas 2', weekdays: [] }, AT);
ok('buat dua tugas', t1.s === 201 && t2.s === 201, [t1.s, t2.s]);
must(t1.j?.id && t2.j?.id, 'tugas gagal dibuat');
ok('weekdays kosong disimpan sebagai null (setiap hari)', t2.j.weekdays === null, t2.j);
ok('memberId bukan uuid -> 400', (await call('POST', '/tasks', { memberId: 'x', title: 't' }, AT)).s === 400);
const master = async () => (await call('GET', '/master', undefined, AT)).j?.sections?.find((s) => s.id === sec.j.id);
let sm = await master();
ok('master memuat bagian > pengurus > 2 tugas', sm?.members?.[0]?.tasks?.length === 2);
ok('tugas urut sesuai pembuatan', sm?.members?.[0]?.tasks?.[0]?.id === t1.j.id);
const ro = await call('POST', `/members/${mem.j.id}/tasks/reorder`, { ids: [t2.j.id, t1.j.id] }, AT);
ok('urutkan tugas', ro.s === 201 && ro.j?.updated === 2, ro);
ok('urutan dengan id asing -> 400', (await call('POST', `/members/${mem.j.id}/tasks/reorder`, { ids: [t1.j.id, randomUUID()] }, AT)).s === 400);
ok('urutan dengan id ganda -> 400', (await call('POST', `/members/${mem.j.id}/tasks/reorder`, { ids: [t1.j.id, t1.j.id] }, AT)).s === 400);
sm = await master();
ok('urutan baru bertahan setelah penolakan', sm?.members?.[0]?.tasks?.[0]?.id === t2.j.id);
ok('patch kosong -> 400', (await call('PATCH', `/tasks/${t1.j.id}`, {}, AT)).s === 400);
ok('ubah lokasi tugas', (await call('PATCH', `/tasks/${t1.j.id}`, { location: 'Aula' }, AT)).j?.location === 'Aula');

console.log('== Akun dan hak akses');
const cp = await call('POST', '/users', { username: pu, password: PW, role: 'pengurus', memberId: mem.j.id }, AT);
ok('buat akun pengurus', cp.s === 201 && !!cp.j?.id, cp);
must(cp.j?.id, 'akun pengurus gagal');
ok('pengurus sama punya dua akun -> 409', (await call('POST', '/users', { username: pu + 'x', password: PW, role: 'pengurus', memberId: mem.j.id }, AT)).s === 409);
ok('memberId tidak ada -> 400', (await call('POST', '/users', { username: pu + 'y', password: PW, role: 'pengurus', memberId: randomUUID() }, AT)).s === 400);
const cb = await call('POST', '/users', { username: bu, password: PW, role: 'pembina' }, AT);
ok('buat akun pembina', cb.s === 201 && !!cb.j?.id, cb);
const pl = await call('POST', '/auth/login', { username: pu, password: PW });
const bl = await call('POST', '/auth/login', { username: bu, password: PW });
ok('login pengurus dan pembina', pl.s === 200 && bl.s === 200, [pl.s, bl.s]);
must(pl.j?.accessToken && bl.j?.accessToken, 'login pengurus/pembina gagal');
const PT = pl.j.accessToken, BT = bl.j.accessToken;
ok('pengurus tidak boleh menilai', (await call('PUT', '/scores', { taskId: t1.j.id, date: today, score: 5 }, PT)).s === 403);
ok('pembina tidak boleh menilai', (await call('PUT', '/scores', { taskId: t1.j.id, date: today, score: 5 }, BT)).s === 403);
ok('pengurus tidak boleh buka /master', (await call('GET', '/master', undefined, PT)).s === 403);
ok('pembina tidak boleh buka /audit', (await call('GET', '/audit', undefined, BT)).s === 403);
ok('pembina tidak boleh buka /users', (await call('GET', '/users', undefined, BT)).s === 403);
ok('pengurus tidak boleh buka rekap harian', (await call('GET', `/reports/daily?date=${today}`, undefined, PT)).s === 403);

console.log('== Penilaian, konflik, idempotensi');
const sc = await call('PUT', '/scores', { taskId: t1.j.id, date: today, score: 8 }, AT);
ok('beri nilai 8', sc.s === 200 && sc.j?.ok === true && !!sc.j?.version, sc);
must(sc.j?.version, 'nilai gagal disimpan');
const day = (await call('GET', `/day/${today}?all=1`, undefined, AT)).j;
ok('hari ini memuat nilai', day?.members?.find((m) => m.id === mem.j.id)?.tasks?.find((t) => t.id === t1.j.id)?.score === 8);
const dp = await call('GET', `/day/${today}`, undefined, PT);
ok('pengurus hanya melihat dirinya', dp.j?.members?.length === 1 && dp.j.members[0].id === mem.j.id, dp.s);
const db = await call('GET', `/day/${today}?all=1`, undefined, BT);
ok('pembina bisa melihat data hari', db.s === 200 && db.j?.members?.some((m) => m.id === mem.j.id));
ok('nilai 11 ditolak', (await call('PUT', '/scores', { taskId: t1.j.id, date: today, score: 11 }, AT)).s === 400);
ok('nilai desimal ditolak', (await call('PUT', '/scores', { taskId: t1.j.id, date: today, score: 7.5 }, AT)).s === 400);
ok('tanggal belum tiba ditolak', (await call('PUT', '/scores', { taskId: t1.j.id, date: future, score: 5 }, AT)).s === 400);
const cf = await call('PUT', '/scores', { taskId: t1.j.id, date: today, score: 6, baseVersion: null }, AT);
ok('versi usang -> konflik, tidak menimpa', cf.j?.conflict === true && cf.j?.current?.score === 8, cf.j);
ok('nilai yang sama bukan konflik', (await call('PUT', '/scores', { taskId: t1.j.id, date: today, score: 8, baseVersion: null }, AT)).j?.ok === true);
ok('versi benar -> berhasil (9)', (await call('PUT', '/scores', { taskId: t1.j.id, date: today, score: 9, baseVersion: sc.j.version }, AT)).j?.ok === true);
ok('force menimpa versi usang (7)', (await call('PUT', '/scores', { taskId: t1.j.id, date: today, score: 7, baseVersion: sc.j.version, force: true }, AT)).j?.ok === true);
const op = randomUUID();
const s2 = await call('PUT', '/scores', { taskId: t2.j.id, date: today, score: 10, clientOpId: op }, AT);
ok('nilai dengan clientOpId', s2.j?.ok === true, s2);
ok('kirim ulang clientOpId -> duplicate', (await call('PUT', '/scores', { taskId: t2.j.id, date: today, score: 10, clientOpId: op }, AT)).j?.duplicate === true);

console.log('== Izin dan rekap');
const rd = async () => (await call('GET', `/reports/daily?date=${today}`, undefined, AT)).j?.find((r) => r.member_id === mem.j.id);
let r = await rd();
ok('rekap harian (7+10)/2 = 8.5', Number(r?.avg_score) === 8.5 && Number(r?.n_scores) === 2, r);
ok('izin tugas 2', (await call('PUT', '/leaves/task', { taskId: t2.j.id, date: today, status: 'sakit' }, AT)).j?.ok === true);
r = await rd();
ok('tugas izin tidak dihitung', Number(r?.avg_score) === 7 && Number(r?.n_scores) === 1, r);
const mo = async () => {
  const j = (await call('GET', `/reports/monthly?month=${month}`, undefined, BT)).j;
  return { m: j?.members?.find((x) => x.member_id === mem.j.id), s: j?.sections?.find((x) => x.id === sec.j.id) };
};
let { m, s } = await mo();
ok('rekap bulanan anggota = 7', Number(m?.avg_score) === 7, m);
ok('rekap bagian = rekap anggota (view bagian konsisten)', Number(s?.avg_score) === 7, s);
ok('izin penuh 1 hari', (await call('PUT', '/leaves/member', { memberId: mem.j.id, date: today, status: 'izin' }, AT)).j?.ok === true);
({ m, s } = await mo());
ok('hari izin penuh tidak dihitung di bagian', s?.avg_score == null, s);
ok('izin tercatat di rekap bulanan', m?.izin === 1, m);
ok('ubah izin -> sakit', (await call('PUT', '/leaves/member', { memberId: mem.j.id, date: today, status: 'sakit' }, AT)).j?.ok === true);
ok('hapus izin penuh', (await call('PUT', '/leaves/member', { memberId: mem.j.id, date: today, status: null }, AT)).j?.ok === true);
ok('hapus izin tugas 2', (await call('PUT', '/leaves/task', { taskId: t2.j.id, date: today, status: null }, AT)).j?.ok === true);
r = await rd();
ok('rekap harian kembali 8.5', Number(r?.avg_score) === 8.5, r);
const tk = (await call('GET', `/reports/tasks?month=${month}`, undefined, BT)).j;
ok('rekap per tugas memuat Tugas 1 (7)', Number(tk?.find((x) => x.task_id === t1.j.id)?.avg_score) === 7);
const me = await call('GET', `/reports/me?month=${month}`, undefined, PT);
ok('pengurus melihat rekap sendiri', me.s === 200 && Number(me.j?.[0]?.avg_score) === 8.5, me.j);

console.log('== Batas edit dan riwayat bagian');
const longAgo = wib(new Date(Date.now() - 10 * 86400_000));
ok('tanggal lewat 7 hari ditolak (nilai)', (await call('PUT', '/scores', { taskId: t1.j.id, date: longAgo, score: 5 }, AT)).s === 400);
ok('tanggal lewat 7 hari ditolak (izin)', (await call('PUT', '/leaves/member', { memberId: mem.j.id, date: longAgo, status: 'izin' }, AT)).s === 400);
ok('tanggal lewat 7 hari ditolak (hapus)', (await call('DELETE', `/scores/${t1.j.id}/${longAgo}`, undefined, AT)).s === 400);
const sec2 = await call('POST', '/sections', { name: 'Uji B ' + sfx }, AT);
must(sec2.j?.id, 'bagian kedua gagal dibuat');
ok('pindah pengurus ke bagian lain', (await call('PATCH', `/members/${mem.j.id}`, { sectionId: sec2.j.id }, AT)).s === 200);
{
  const j = (await call('GET', `/reports/monthly?month=${month}`, undefined, BT)).j;
  const a1 = j?.sections?.find((x) => x.id === sec.j.id), b1 = j?.sections?.find((x) => x.id === sec2.j.id);
  ok('riwayat tetap di bagian lama setelah pindah', Number(a1?.avg_score) === 8.5 && Number(a1?.n_scores) === 2, a1);
  ok('bagian baru belum punya nilai lama', b1?.avg_score == null, b1);
}
ok('kembalikan pengurus ke bagian awal', (await call('PATCH', `/members/${mem.j.id}`, { sectionId: sec.j.id }, AT)).s === 200);

console.log('== Hapus nilai dan sync offline');
ok('hapus nilai tugas 1', (await call('DELETE', `/scores/${t1.j.id}/${today}`, undefined, AT)).j?.deleted === true);
ok('hapus lagi -> deleted false', (await call('DELETE', `/scores/${t1.j.id}/${today}`, undefined, AT)).j?.deleted === false);
const d2 = (await call('GET', `/day/${today}?all=1`, undefined, AT)).j;
ok('nilai terhapus tidak tampil', d2?.members?.find((x) => x.id === mem.j.id)?.tasks?.find((t) => t.id === t1.j.id)?.score == null);
const sy = await call('POST', '/sync', { ops: [
  { type: 'score', data: { taskId: t1.j.id, date: today, score: 5, clientOpId: randomUUID() } },
  { type: 'score', data: { taskId: 'bukan-uuid', date: today, score: 5 } },
  { type: 'memberLeave', data: { memberId: mem.j.id, date: today, status: null } },
] }, AT);
const sr = sy.j?.results || [];
ok('sync: tiap operasi berdiri sendiri', sr[0]?.ok === true && sr[1]?.ok === false && sr[2]?.ok === true, sr);
ok('sync lebih dari 200 operasi ditolak', (await call('POST', '/sync', { ops: Array(201).fill({ type: 'score', data: {} }) }, AT)).s === 400);

console.log('== Audit');
const au1 = await call('GET', '/audit?limit=100', undefined, AT);
ok('audit tercatat', Array.isArray(au1.j) && au1.j.length > 0);
ok('audit izin menyimpan status lama', au1.j?.some((x) => x.entity === 'member_leave' && x.old_data?.status === 'izin'));
ok('audit before=abc -> 400', (await call('GET', '/audit?before=abc', undefined, AT)).s === 400);

console.log('== Token');
const r1 = a.j.refreshToken;
const rf = await call('POST', '/auth/refresh', { refreshToken: r1 });
ok('refresh memutar token', rf.s === 200 && !!rf.j?.refreshToken && rf.j.refreshToken !== r1, rf.s);
must(rf.j?.refreshToken, 'refresh gagal');
ok('token lama dipakai ulang ditolak', (await call('POST', '/auth/refresh', { refreshToken: r1 })).s === 401);
const rf2 = await call('POST', '/auth/refresh', { refreshToken: rf.j.refreshToken });
ok('pemakaian ulang <10 dtk tidak mencabut semua sesi', rf2.s === 200, rf2.s);
must(rf2.j?.refreshToken, 'refresh ke-2 gagal');
const [x, y] = await Promise.all([
  call('POST', '/auth/refresh', { refreshToken: rf2.j.refreshToken }),
  call('POST', '/auth/refresh', { refreshToken: rf2.j.refreshToken }),
]);
ok('refresh paralel: hanya satu yang berhasil', [x.s, y.s].filter((v) => v === 200).length === 1, [x.s, y.s]);
const win = x.s === 200 ? x : y;
if (process.env.SMOKE_SLOW) {
  await sleep(11_000);
  ok('[lambat] token lama >10 dtk dipakai ulang ditolak', (await call('POST', '/auth/refresh', { refreshToken: rf2.j.refreshToken })).s === 401);
  ok('[lambat] semua sesi akun dicabut', (await call('POST', '/auth/refresh', { refreshToken: win.j?.refreshToken || 'x'.repeat(40) })).s === 401);
}
ok('logout pembina', (await call('POST', '/auth/logout', { refreshToken: bl.j.refreshToken })).s === 204);
ok('refresh setelah logout ditolak', (await call('POST', '/auth/refresh', { refreshToken: bl.j.refreshToken })).s === 401);

console.log('== Reset password dan nonaktifkan akun');
ok('password pendek ditolak', (await call('PATCH', `/users/${cp.j.id}`, { password: 'abc' }, AT)).s === 400);
ok('reset password pengurus', (await call('PATCH', `/users/${cp.j.id}`, { password: PW2 }, AT)).j?.ok === true);
ok('sesi lama pengurus dicabut', (await call('POST', '/auth/refresh', { refreshToken: pl.j.refreshToken })).s === 401);
ok('password lama ditolak', (await call('POST', '/auth/login', { username: pu, password: PW })).s === 401);
ok('password baru bisa login', (await call('POST', '/auth/login', { username: pu, password: PW2 })).s === 200);
ok('nonaktifkan pembina', (await call('PATCH', `/users/${cb.j.id}`, { isActive: false }, AT)).j?.ok === true);
ok('pembina nonaktif tidak bisa login', (await call('POST', '/auth/login', { username: bu, password: PW })).s === 401);
ok('tidak bisa menonaktifkan akun sendiri', (await call('PATCH', `/users/${meA.id}`, { isActive: false }, AT)).s === 400);

console.log('== Minimal satu Admin aktif');
const ca = await call('POST', '/users', { username: au, password: PW, role: 'admin' }, AT);
ok('buat Admin ke-2', ca.s === 201 && !!ca.j?.id, ca);
must(ca.j?.id, 'Admin ke-2 gagal dibuat');
const al = await call('POST', '/auth/login', { username: au, password: PW });
must(al.j?.accessToken, 'login Admin ke-2 gagal');
const A2T = al.j.accessToken;
ok('Admin ke-2 boleh menonaktifkan Admin 1 (masih ada 1 aktif)', (await call('PATCH', `/users/${meA.id}`, { isActive: false }, A2T)).s === 200);
// token Admin 1 masih berlaku <=15 menit; dipakai untuk menguji penjaga Admin terakhir
ok('Admin terakhir tidak bisa dinonaktifkan', (await call('PATCH', `/users/${ca.j.id}`, { isActive: false }, AT)).s === 400);
ok('aktifkan lagi Admin 1', (await call('PATCH', `/users/${meA.id}`, { isActive: true }, A2T)).s === 200);

console.log('== Nonaktifkan data master');
ok('nonaktifkan tugas 2', (await call('PATCH', `/tasks/${t2.j.id}`, { isActive: false }, AT)).j?.is_active === false);
const d3 = (await call('GET', `/day/${today}?all=1`, undefined, AT)).j;
ok('tugas nonaktif tidak tampil di hari', !d3?.members?.find((z) => z.id === mem.j.id)?.tasks?.some((t) => t.id === t2.j.id));
ok('nonaktifkan pengurus', (await call('PATCH', `/members/${mem.j.id}`, { isActive: false }, AT)).j?.is_active === false);
const us = (await call('GET', '/users', undefined, AT)).j || [];
ok('akun pengurus ikut nonaktif', us.find((z) => z.id === cp.j.id)?.is_active === false);
ok('akun pengurus nonaktif tak bisa diaktifkan sebelum pengurusnya', (await call('PATCH', `/users/${cp.j.id}`, { isActive: true }, AT)).s === 400);
ok('pengurus nonaktif hilang dari rekap harian', !(await rd()));
ok('audit tidak memuat password', !JSON.stringify((await call('GET', '/audit?limit=200', undefined, AT)).j).includes(PW2));

console.log('== Bersih-bersih');
await call('PATCH', `/users/${ca.j.id}`, { isActive: false }, AT);
await call('PATCH', `/sections/${sec.j.id}`, { isActive: false }, AT);

summary();
process.exit(fail ? 1 : 0);
