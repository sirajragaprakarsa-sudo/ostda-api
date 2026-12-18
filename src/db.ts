import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Pool, PoolClient, types } from 'pg';

types.setTypeParser(1082, (v) => v); // DATE tetap string 'YYYY-MM-DD', tanpa geser zona waktu

@Injectable()
export class Db implements OnModuleDestroy {
  pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 10 });

  q<T = any>(sql: string, p: any[] = []): Promise<T[]> {
    return this.pool.query(sql, p).then((r) => r.rows as T[]);
  }

  async tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const r = await fn(c);
      await c.query('COMMIT');
      return r;
    } catch (e) {
      await c.query('ROLLBACK');
      throw e;
    } finally {
      c.release();
    }
  }

  onModuleDestroy() { return this.pool.end(); }
}
