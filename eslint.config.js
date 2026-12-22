import ts from 'typescript-eslint'
export default ts.config(
  {
    ignores: [
      '**/dist/**',
      '**/.pio/**',
      '**/node_modules/**',
      '.tools/**',
      'data/**',
      'data-*/**',
      '**/.venv/**',
      '**/.turbo/**',
      '**/playwright-report/**',
      'test-results/**',
    ],
  },
  ...ts.configs.recommended,
)
