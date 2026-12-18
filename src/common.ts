import {
  BadRequestException, CanActivate, ExecutionContext, ForbiddenException, Injectable,
  SetMetadata, UnauthorizedException, createParamDecorator,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { z } from 'zod';

export type Role = 'admin' | 'pengurus' | 'pembina';
export interface AuthUser { sub: string; role: Role; mid: string | null; username: string }

export const Public = () => SetMetadata('public', true);
export const Roles = (...r: Role[]) => SetMetadata('roles', r);
export const Me = createParamDecorator((_d, ctx: ExecutionContext) => ctx.switchToHttp().getRequest().user as AuthUser);

export const DATE = z.string().regex(/^\d{4}-\d\d-\d\d$/).refine((s) => !isNaN(Date.parse(s)), 'tanggal tidak valid');
export const MONTH = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
export const todayWib = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Jakarta' });
export const shiftDate = (ds: string, days: number) => new Date(Date.parse(ds + 'T00:00:00Z') + days * 86_400_000).toISOString().slice(0, 10);
// Berapa hari ke belakang Admin boleh mengubah nilai/izin. Bawaan 7; 0 = tanpa batas (EDIT_WINDOW_DAYS).
export const editWindowDays = () => {
  const raw = process.env.EDIT_WINDOW_DAYS;
  const n = raw === undefined || raw === '' ? 7 : Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : 7;
};

export function parse<T>(schema: z.ZodType<T>, data: unknown): T {
  const r = schema.safeParse(data);
  if (!r.success) throw new BadRequestException(r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  return r.data;
}

// Guard global: semua endpoint wajib login kecuali @Public(); @Roles() membatasi peran.
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private jwt: JwtService, private ref: Reflector) {}
  canActivate(ctx: ExecutionContext) {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.ref.getAllAndOverride('public', targets)) return true;
    const req = ctx.switchToHttp().getRequest();
    const h: string = req.headers.authorization || '';
    if (!h.startsWith('Bearer ')) throw new UnauthorizedException();
    try { req.user = this.jwt.verify(h.slice(7)); } catch { throw new UnauthorizedException(); }
    const roles = this.ref.getAllAndOverride<Role[]>('roles', targets);
    if (roles && !roles.includes(req.user.role)) throw new ForbiddenException();
    return true;
  }
}
