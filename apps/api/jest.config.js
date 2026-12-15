/** @type {import('jest').Config} */
module.exports = {
  testEnvironment: 'node',
  // Prisma's generated client uses ESM-style '.js' suffixes on relative imports.
  moduleNameMapper: { '^(\\.{1,2}/.*)\\.js$': '$1' },
  rootDir: 'src',
  testRegex: '.*\\.spec\\.ts$',
  transform: { '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/../tsconfig.json' }] },
};
