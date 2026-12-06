/**
 * pm2 app for the Matchday test instance (Long Tail hackathon). Runs beside
 * production from its OWN checkout of the `coingecko` branch (never
 * production's folder), on its own port, reading only .env.matchday (Neon
 * database, MATCHDAY_ENABLED=true). Caddy serves it as test-api.formation.titalabs.xyz.
 *
 *   npm ci && npm run build
 *   pm2 start ecosystem.matchday.config.cjs
 *   pm2 logs formation-matchday
 */
module.exports = {
  apps: [
    {
      name: 'formation-matchday',
      script: 'dist/main.js',
      cwd: __dirname,
      env: { NODE_ENV: 'production', ENV_FILE: '.env.matchday' },
      max_memory_restart: '400M',
    },
  ],
};
