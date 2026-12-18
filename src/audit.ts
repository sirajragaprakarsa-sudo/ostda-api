import { PoolClient } from 'pg';

// Catat perubahan ke audit_logs di dalam transaksi yang sama dengan perubahannya.
export async function audit(
  c: PoolClient, actor: string, entity: string, id: string, action: 'create' | 'update' | 'delete' | 'restore' | string,
  o: unknown, n: unknown,
) {
  await c.query(
    'INSERT INTO audit_logs(actor_id,entity,entity_id,action,old_data,new_data) VALUES($1,$2,$3,$4,$5,$6)',
    [actor, entity, id, action, o ?? null, n ?? null],
  );
}
