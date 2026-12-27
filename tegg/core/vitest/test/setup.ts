if (!process.env.EGG_TYPESCRIPT) {
  process.env.EGG_TYPESCRIPT = 'true';
}

// Standalone tests need a TypeScript loader unless the parent already supplies one.
const nodeOptions = process.env.NODE_OPTIONS ?? '';
const loaders = ['/scripts/ts-register.mjs', '@oxc-node/core/register', 'vite-plus/register', 'tsx/esm'];
if (!loaders.some((loader) => nodeOptions.includes(loader))) {
  process.env.NODE_OPTIONS = `${nodeOptions} --import=vite-plus/register`.trim();
}
