// PM2 process configuration for Ubuntu/Debian VPS or dedicated Node.js hosts
// Usage:
//   npm run build && npm run build:server
//   pm2 start ecosystem.config.cjs --env production
//   pm2 save && pm2 startup

module.exports = {
  apps: [
    {
      name: 'apigrade',
      script: './dist-server/server.js',
      instances: 'max',
      exec_mode: 'cluster',
      max_memory_restart: '512M',
      watch: false,
      kill_timeout: 8000,
      listen_timeout: 10000,
      env_production: {
        NODE_ENV: 'production',
        APP_ENV: 'production',
        PORT: 3000,
        LOG_LEVEL: 'info',
      },
    },
  ],
};
