// Environment configuration. Secrets come from env (Render dashboard); nothing is hard-coded.
export type Config = {
  port: number;
  databaseUrl: string | null;
  allowedOrigins: (string | RegExp)[];
  production: boolean;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const origins = (env.ALLOWED_ORIGIN ?? '')
    .split(',')
    .map((s) => s.trim().replace(/\/$/, ''))
    .filter(Boolean);
  const production = env.NODE_ENV === 'production';
  const allowed: (string | RegExp)[] = [...origins];
  // Any local dev server port, outside production only.
  if (!production) allowed.push(/^http:\/\/(localhost|127\.0\.0\.1):\d+$/);
  return {
    port: Number(env.PORT) || 8790,
    databaseUrl: env.DATABASE_URL || null,
    allowedOrigins: allowed,
    production,
  };
}
