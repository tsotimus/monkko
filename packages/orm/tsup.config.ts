import { defineConfig } from 'tsup'

export default defineConfig({
  entry: ['src/index.ts', 'src/*/index.ts'],
  format: ['esm'],
  dts: {
    compilerOptions: {
      // tsup 8 injects deprecated baseUrl during dts emit; tsup 9 needs Node 22+.
      ignoreDeprecations: '6.0',
    },
  },
  sourcemap: true,
  clean: true,
  external: ['zod', 'mongodb'],
  outDir: 'dist',
})
