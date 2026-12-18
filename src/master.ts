import {
  BadRequestException, Body, ConflictException, Controller, Get, Injectable, NotFoundException, Param, Patch, Post,
} from '@nestjs/common';
import * as argon2 from 'argon2';
import { PoolClient } from 'pg';
import { z } from 'zod';
import { audit } from './audit';
import { AuthUser, Me, Roles, parse } from './common';
import { Db } from './db';

// Kelola data master untuk Admin: bagian, pengurus, tugas, dan akun.
// Tidak ada hapus permanen: semuanya dinonaktifkan (is_active=false) supaya riwayat nilai tetap utuh.
// Skema database tidak berubah; semua kolom di bawah sudah ada di ostda_schema.sql.

const ID = z.string().uuid();
const Name = z.string().trim().min(1).max(100);
const Sort = z.number().int().min(0).max(1_000_000);
// string kosong dianggap "kosongkan"; undefined = tidak diubah
const Txt = z.string().trim().max(100).nullable().optional().transform((v) => (v === '' ? null : v));
// 0=Senin ... 6=Minggu. Kosong/null = tampil setiap hari.
const Wd = z.array(z.number().int().min(0).max(6)).max(7).nullable().optional()
  .transform((v) => (v == null ? v : v.length ? [...new Set(v)].sort((a, b) => a - b) : null));

const SectionNew = z.object({ name: Name, sortOrder: Sort.optional() });
const SectionPatch = z.object({ name: Name.optional(), sortOrder: Sort.optional(), isActive: z.boolean().optional() });
const MemberNew = z.object({ sectionId: ID, fullName: Name });
const MemberPatch = z.object({ fullName: Name.optional(), sectionId: ID.optional(), isActive: z.boolean().optional() });
const TaskNew = z.object({ memberId: ID, title: Name, location: Txt, timeText: Txt, freqText: Txt, weekdays: Wd, sortOrder: Sort.optional() });
const TaskPatch = z.object({
  title: Name.optional(), location: Txt, timeText: Txt, freqText: Txt, weekdays: Wd,
  sortOrder: Sort.optional(), isActive: z.boolean().optional(),
});
const Order = z.object({ ids: z.array(ID).min(1).max(500) });
const UserPatch = z.object({ isActive: z.boolean().optional(), password: z.string().min(8).max(200).optional() });

const pick = (o: any, keys: string[]) => Object.fromEntries(keys.map((k) => [k, o[k]]));

// UPDATE dinamis. Nama tabel dan kolom hanya berasal dari kode ini (bukan dari input pengguna).
async function update(c: PoolClient, table: string, id: string, cols: Record<string, unknown>) {
  const keys = Object.keys(cols).filter((k) => cols[k] !== undefined);
  if (!keys.length) throw new BadRequestException('Tidak ada yang diubah.');
  const old = (await c.query(`SELECT * FROM ${table} WHERE id=$1 FOR UPDATE`, [id])).rows[0];
  if (!old) throw new NotFoundException('Data tidak ditemukan.');
  const row = (await c.query(
    `UPDATE ${table} SET ${keys.map((k, n) => `${k}=$${n + 2}`).join(', ')} WHERE id=$1 RETURNING *`,
    [id, ...keys.map((k) => cols[k])],
  )).rows[0];
  return { old, row, keys };
}

const noDup = (ids: string[]) => {
  if (new Set(ids).size !== ids.length) throw new BadRequestException('Daftar urutan memuat id ganda.');
};

const dupSection = (e: any) => {
  if (e?.code === '23505') throw new ConflictException('Nama bagian sudah dipakai.');
  throw e;
};

@Injectable()
export class MasterService {
  constructor(private db: Db) {}

  // Semua data master (termasuk yang nonaktif) untuk layar Kelola Data.
  async list() {
    const [sections, members, tasks, users] = await Promise.all([
      this.db.q('SELECT id, name, sort_order, is_active FROM sections ORDER BY sort_order, name'),
      this.db.q('SELECT id, section_id, full_name, is_active FROM members ORDER BY full_name'),
      this.db.q(`SELECT id, member_id, title, location, time_text, freq_text, weekdays, sort_order, is_active
                   FROM tasks ORDER BY sort_order, created_at`),
      this.db.q('SELECT id, username, role, member_id, is_active FROM users'),
    ]);
    return {
      sections: sections.map((s) => ({
        ...s,
        members: members.filter((m) => m.section_id === s.id).map((m) => ({
          ...m,
          account: users.find((u) => u.member_id === m.id) ?? null,
          tasks: tasks.filter((t) => t.member_id === m.id),
        })),
      })),
    };
  }

  // ---- bagian
  createSection(actor: string, i: z.infer<typeof SectionNew>) {
    return this.db.tx(async (c) => {
      const order = i.sortOrder ?? (await c.query('SELECT coalesce(max(sort_order),0)+1 AS n FROM sections')).rows[0].n;
      try {
        const r = (await c.query(
          'INSERT INTO sections(name, sort_order) VALUES($1,$2) RETURNING id, name, sort_order, is_active', [i.name, order])).rows[0];
        await audit(c, actor, 'section', r.id, 'create', null, r);
        return r;
      } catch (e) { return dupSection(e); }
    });
  }

  patchSection(actor: string, id: string, i: z.infer<typeof SectionPatch>) {
    return this.db.tx(async (c) => {
      try {
        const { old, row, keys } = await update(c, 'sections', id, { name: i.name, sort_order: i.sortOrder, is_active: i.isActive });
        await audit(c, actor, 'section', id, 'update', pick(old, keys), pick(row, keys));
        return row;
      } catch (e) { return dupSection(e); }
    });
  }

  reorderSections(actor: string, ids: string[]) {
    noDup(ids);
    return this.db.tx(async (c) => {
      const r = await c.query(
        `UPDATE sections SET sort_order = x.ord * 10
           FROM unnest($1::uuid[]) WITH ORDINALITY AS x(id, ord) WHERE sections.id = x.id`, [ids]);
      if (r.rowCount !== ids.length) throw new BadRequestException('Ada bagian yang tidak dikenal.');
      await audit(c, actor, 'section', 'order', 'update', null, { ids });
      return { ok: true, updated: r.rowCount };
    });
  }

  // ---- pengurus
  private async activeSection(c: PoolClient, id: string) {
    if (!(await c.query('SELECT 1 FROM sections WHERE id=$1 AND is_active', [id])).rowCount)
      throw new BadRequestException('Bagian tidak ditemukan atau nonaktif.');
  }

  createMember(actor: string, i: z.infer<typeof MemberNew>) {
    return this.db.tx(async (c) => {
      await this.activeSection(c, i.sectionId);
      const r = (await c.query(
        'INSERT INTO members(section_id, full_name) VALUES($1,$2) RETURNING id, section_id, full_name, is_active',
        [i.sectionId, i.fullName])).rows[0];
      await audit(c, actor, 'member', r.id, 'create', null, r);
      return r;
    });
  }

  patchMember(actor: string, id: string, i: z.infer<typeof MemberPatch>) {
    return this.db.tx(async (c) => {
      if (i.sectionId) await this.activeSection(c, i.sectionId);
      const { old, row, keys } = await update(c, 'members', id, { full_name: i.fullName, section_id: i.sectionId, is_active: i.isActive });
      if (i.isActive === false) {
        // pengurus nonaktif: akun loginnya ikut nonaktif dan semua sesinya dicabut
        await c.query('UPDATE users SET is_active=false WHERE member_id=$1', [id]);
        await c.query(
          `UPDATE refresh_tokens SET revoked_at=now() WHERE revoked_at IS NULL
              AND user_id IN (SELECT id FROM users WHERE member_id=$1)`, [id]);
      }
      await audit(c, actor, 'member', id, 'update', pick(old, keys), pick(row, keys));
      return row;
    });
  }

  // ---- tugas
  createTask(actor: string, i: z.infer<typeof TaskNew>) {
    return this.db.tx(async (c) => {
      if (!(await c.query('SELECT 1 FROM members WHERE id=$1 AND is_active', [i.memberId])).rowCount)
        throw new BadRequestException('Pengurus tidak ditemukan atau nonaktif.');
      const order = i.sortOrder ??
        (await c.query('SELECT coalesce(max(sort_order),0)+1 AS n FROM tasks WHERE member_id=$1', [i.memberId])).rows[0].n;
      const r = (await c.query(
        `INSERT INTO tasks(member_id, title, location, time_text, freq_text, weekdays, sort_order)
         VALUES($1,$2,$3,$4,$5,$6,$7)
         RETURNING id, member_id, title, location, time_text, freq_text, weekdays, sort_order, is_active`,
        [i.memberId, i.title, i.location ?? null, i.timeText ?? null, i.freqText ?? null, i.weekdays ?? null, order])).rows[0];
      await audit(c, actor, 'task', r.id, 'create', null, r);
      return r;
    });
  }

  patchTask(actor: string, id: string, i: z.infer<typeof TaskPatch>) {
    return this.db.tx(async (c) => {
      const { old, row, keys } = await update(c, 'tasks', id, {
        title: i.title, location: i.location, time_text: i.timeText, freq_text: i.freqText,
        weekdays: i.weekdays, sort_order: i.sortOrder, is_active: i.isActive,
      });
      await audit(c, actor, 'task', id, 'update', pick(old, keys), pick(row, keys));
      return row;
    });
  }

  reorderTasks(actor: string, memberId: string, ids: string[]) {
    noDup(ids);
    return this.db.tx(async (c) => {
      const r = await c.query(
        `UPDATE tasks SET sort_order = x.ord * 10
           FROM unnest($1::uuid[]) WITH ORDINALITY AS x(id, ord)
          WHERE tasks.id = x.id AND tasks.member_id = $2`, [ids, memberId]);
      if (r.rowCount !== ids.length) throw new BadRequestException('Ada tugas yang bukan milik pengurus ini atau tidak dikenal.');
      await audit(c, actor, 'task', `order:${memberId}`, 'update', null, { ids });
      return { ok: true, updated: r.rowCount };
    });
  }

  // ---- akun
  listUsers() {
    return this.db.q(
      `SELECT u.id, u.username, u.role, u.member_id, u.is_active, u.created_at, m.full_name AS member_name
         FROM users u LEFT JOIN members m ON m.id = u.member_id
        ORDER BY u.role, u.username`);
  }

  async patchUser(actor: string, id: string, i: z.infer<typeof UserPatch>) {
    if (i.isActive === undefined && i.password === undefined) throw new BadRequestException('Tidak ada yang diubah.');
    if (i.isActive === false && id === actor) throw new BadRequestException('Tidak bisa menonaktifkan akun sendiri.');
    const hash = i.password ? await argon2.hash(i.password) : null;
    return this.db.tx(async (c) => {
      const u = (await c.query(
        `SELECT u.id, u.username, u.role, u.is_active, m.is_active AS member_active, u.member_id
           FROM users u LEFT JOIN members m ON m.id = u.member_id WHERE u.id=$1 FOR UPDATE OF u`, [id])).rows[0];
      if (!u) throw new NotFoundException('Akun tidak ditemukan.');
      if (i.isActive === true && u.member_id && !u.member_active)
        throw new BadRequestException('Aktifkan dulu pengurus pemilik akun ini.');
      if (i.isActive === false && u.role === 'admin' && u.is_active) {
        // kunci supaya dua Admin tidak bisa saling menonaktifkan secara bersamaan
        await c.query("SELECT pg_advisory_xact_lock(hashtext('ostda:admins'))");
        const n = (await c.query("SELECT count(*)::int AS n FROM users WHERE role='admin' AND is_active AND id<>$1", [id])).rows[0].n;
        if (n < 1) throw new BadRequestException('Harus ada minimal satu Admin aktif.');
      }
      if (i.isActive !== undefined) await c.query('UPDATE users SET is_active=$2 WHERE id=$1', [id, i.isActive]);
      if (hash) await c.query('UPDATE users SET password_hash=$2 WHERE id=$1', [id, hash]);
      if (i.isActive === false || hash) // cabut semua sesi: akun harus login ulang
        await c.query('UPDATE refresh_tokens SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL', [id]);
      await audit(c, actor, 'user', id, 'update', { username: u.username, isActive: u.is_active },
        { isActive: i.isActive ?? u.is_active, passwordReset: !!hash }); // password tidak pernah dicatat
      return { ok: true };
    });
  }
}

@Controller()
@Roles('admin')
export class MasterController {
  constructor(private m: MasterService) {}

  @Get('master') list() { return this.m.list(); }

  @Post('sections') addSection(@Me() u: AuthUser, @Body() b: unknown) { return this.m.createSection(u.sub, parse(SectionNew, b)); }
  @Post('sections/reorder') orderSections(@Me() u: AuthUser, @Body() b: unknown) { return this.m.reorderSections(u.sub, parse(Order, b).ids); }
  @Patch('sections/:id') editSection(@Me() u: AuthUser, @Param('id') id: string, @Body() b: unknown) {
    return this.m.patchSection(u.sub, parse(ID, id), parse(SectionPatch, b));
  }

  @Post('members') addMember(@Me() u: AuthUser, @Body() b: unknown) { return this.m.createMember(u.sub, parse(MemberNew, b)); }
  @Patch('members/:id') editMember(@Me() u: AuthUser, @Param('id') id: string, @Body() b: unknown) {
    return this.m.patchMember(u.sub, parse(ID, id), parse(MemberPatch, b));
  }
  @Post('members/:id/tasks/reorder') orderTasks(@Me() u: AuthUser, @Param('id') id: string, @Body() b: unknown) {
    return this.m.reorderTasks(u.sub, parse(ID, id), parse(Order, b).ids);
  }

  @Post('tasks') addTask(@Me() u: AuthUser, @Body() b: unknown) { return this.m.createTask(u.sub, parse(TaskNew, b)); }
  @Patch('tasks/:id') editTask(@Me() u: AuthUser, @Param('id') id: string, @Body() b: unknown) {
    return this.m.patchTask(u.sub, parse(ID, id), parse(TaskPatch, b));
  }

  @Get('users') users() { return this.m.listUsers(); }
  @Patch('users/:id') editUser(@Me() u: AuthUser, @Param('id') id: string, @Body() b: unknown) {
    return this.m.patchUser(u.sub, parse(ID, id), parse(UserPatch, b));
  }
}
