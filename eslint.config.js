import ts from 'typescript-eslint'
export default ts.config(
  {
    ignores: [
      '**/dist/**',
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
