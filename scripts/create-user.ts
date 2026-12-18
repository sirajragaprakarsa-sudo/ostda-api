// Pakai: npm run create-user -- <username> <password> <admin|pengurus|pembina> [memberId]
import 'dotenv/config';
import * as argon2 from 'argon2';
import { Pool } from 'pg';

(async () => {
  const [username, password, role, memberId] = process.argv.slice(2);
  if (!username || !password || !['admin', 'pengurus', 'pembina'].includes(role) || password.length < 8) {
    console.error('Pakai: npm run create-user -- <username> <password min 8> <admin|pengurus|pembina> [memberId]');
    process.exit(1);
  }
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  await pool.query('INSERT INTO users(username,password_hash,role,member_id) VALUES($1,$2,$3,$4)',
    [username.toLowerCase(), await argon2.hash(password), role, memberId ?? null]);
  console.log(`Akun ${username} (${role}) dibuat.`);
  await pool.end();
})().catch((e) => { console.error(e.message); process.exit(1); });
