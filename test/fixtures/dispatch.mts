// Minimal host adapter for existing CLI regression fixtures. Never included in npm packages.
if (process.argv[2] !== 'fit-motion') throw new Error('Expected fit-motion');
process.argv[2] = '--motion';
await import('./cli.mts');
