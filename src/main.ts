import 'dotenv/config';
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import helmet from 'helmet';
import { AppModule } from './app.module';

async function bootstrap() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL belum diisi');
  if ((process.env.JWT_SECRET || '').length < 32) throw new Error('JWT_SECRET minimal 32 karakter');
  const app = await NestFactory.create(AppModule);
  // Di belakang Nginx/Caddy, isi TRUST_PROXY=1 agar pembatas login membaca IP klien asli, bukan IP proxy.
  const hops = Number(process.env.TRUST_PROXY);
  if (hops > 0) (app.getHttpAdapter().getInstance() as any).set('trust proxy', hops);
  app.use(helmet());
  const origins = (process.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  app.enableCors({ origin: origins.length ? origins : false });
  app.enableShutdownHooks();
  await app.listen(Number(process.env.PORT) || 3000);
}
bootstrap();
