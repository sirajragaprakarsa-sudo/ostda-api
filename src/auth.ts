import { BadRequestException, Body, ConflictException, Controller, Get, HttpCode, Injectable, Post, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Throttle } from '@nestjs/throttler';
import * as argon2 from 'argon2';
import { createHash, randomBytes } from 'crypto';
import { z } from 'zod';
import { Db } from './db';
import { AuthUser, Me, Public, Roles, parse } from './common';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const BAD = 'Username atau password salah.';

@Injectable()
export class AuthService {
  private dummy = argon2.hash('dummy-password'); // supaya waktu respons sama untuk user yang tidak ada
  constructor(private db: Db, private jwt: JwtService) {}

  private async issue(u: any) {
    const accessToken = this.jwt.sign({ sub: u.id, role: u.role, mid: u.member_id, username: u.username });
    const refreshToken = randomBytes(48).toString('hex');
    await this.db.q(
      `INSERT INTO refresh_tokens(user_id, token_hash, expires_at) VALUES($1,$2, now() + interval '30 days')`,
      [u.id, sha(refreshToken)],
    );
    return { accessToken, refreshToken, role: u.role, username: u.username, memberId: u.member_id };
  }

  async login(username: string, password: string) {
    const [u] = await this.db.q('SELECT * FROM users WHERE username=$1 AND is_active', [username]);
    const ok = await argon2.verify(u ? u.password_hash : await this.dummy, password).catch(() => false);
    if (!u || !ok) throw new UnauthorizedException(BAD);
    return this.issue(u);
  }

  async refresh(token: string) {
    // Pemutaran atomik: hanya satu permintaan yang bisa memakai token ini.
    const [t] = await this.db.q(
      'UPDATE refresh_tokens SET revoked_at=now() WHERE token_hash=$1 AND revoked_at IS NULL AND expires_at > now() RETURNING *',
      [sha(token)]);
    if (!t) {
      // Token lama dipakai ulang lebih dari 10 detik setelah diputar = kemungkinan dicuri: cabut semua sesi.
      // Jeda 10 detik melindungi pengiriman ulang yang sah (balasan hilang di jaringan lemah).
      await this.db.q(
        `UPDATE refresh_tokens SET revoked_at=now() WHERE revoked_at IS NULL AND user_id=
           (SELECT user_id FROM refresh_tokens WHERE token_hash=$1 AND revoked_at < now() - interval '10 seconds' AND expires_at > now())`,
        [sha(token)]);
      throw new UnauthorizedException();
    }
    const [u] = await this.db.q('SELECT * FROM users WHERE id=$1 AND is_active', [t.user_id]);
    if (!u) throw new UnauthorizedException();
    return this.issue(u);
  }

  logout(token: string) {
    return this.db.q('UPDATE refresh_tokens SET revoked_at=now() WHERE token_hash=$1 AND revoked_at IS NULL', [sha(token)]);
  }

  async createUser(i: { username: string; password: string; role: string; memberId?: string }) {
    try {
      const [u] = await this.db.q(
        'INSERT INTO users(username,password_hash,role,member_id) VALUES($1,$2,$3,$4) RETURNING id,username,role,member_id',
        [i.username, await argon2.hash(i.password), i.role, i.memberId ?? null],
      );
      return u;
    } catch (e: any) {
      if (e.code === '23505') throw new ConflictException('Username atau pengurus tersebut sudah punya akun.');
      if (e.code === '23503') throw new BadRequestException('Pengurus tidak ditemukan.');
      throw e;
    }
  }
}

const LoginIn = z.object({ username: z.string().trim().min(1).max(50), password: z.string().min(1).max(200) });
const TokenIn = z.object({ refreshToken: z.string().min(20).max(200) });
const UserIn = z.object({
  username: z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{3,30}$/),
  password: z.string().min(8).max(200),
  role: z.enum(['admin', 'pengurus', 'pembina']),
  memberId: z.string().uuid().optional(),
}).refine((v) => v.role !== 'pengurus' || v.memberId, { message: 'pengurus wajib punya memberId', path: ['memberId'] });

@Controller()
export class AuthController {
  constructor(private auth: AuthService) {}

  @Public() @Throttle({ default: { limit: Number(process.env.LOGIN_LIMIT) || 5, ttl: 60_000 } }) @Post('auth/login') @HttpCode(200)
  login(@Body() b: unknown) { const i = parse(LoginIn, b); return this.auth.login(i.username.toLowerCase(), i.password); }

  @Public() @Post('auth/refresh') @HttpCode(200)
  refresh(@Body() b: unknown) { return this.auth.refresh(parse(TokenIn, b).refreshToken); }

  @Public() @Post('auth/logout') @HttpCode(204)
  async logout(@Body() b: unknown) { await this.auth.logout(parse(TokenIn, b).refreshToken); }

  @Get('me') me(@Me() u: AuthUser) { return { id: u.sub, username: u.username, role: u.role, memberId: u.mid }; }

  @Roles('admin') @Post('users')
  createUser(@Body() b: unknown) { return this.auth.createUser(parse(UserIn, b)); }
}
