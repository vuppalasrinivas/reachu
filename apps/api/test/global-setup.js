// Apply migrations to the test database once per run.
const { execSync } = require('node:child_process');
const { resolve } = require('node:path');

module.exports = async () => {
  require('./setup-env');
  execSync('npx prisma migrate deploy', {
    cwd: resolve(__dirname, '../../../packages/db'),
    stdio: 'inherit',
    env: process.env,
  });
};
