import { FlatCompat } from '@eslint/eslintrc';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const compat = new FlatCompat({ baseDirectory: __dirname });

/**
 * ESLint flat config.
 *
 * Baseline is Next.js's own rule set. The additions encode architectural rules that are easy
 * to break by accident and invisible in code review:
 *
 *  1. A module that begins with `import 'server-only'` must be imported ONLY from a server
 *     context. Browser code importing it would leak database access into the bundle.
 *  2. Domain modules (`src/modules`) must not depend on React or the Next runtime, so they can
 *     run inside cron jobs and under Vitest.
 */
export default [
  ...compat.extends('next/core-web-vitals', 'next/typescript'),
  { ignores: ['.next/**', 'node_modules/**', 'coverage/**', 'next-env.d.ts'] },
  {
    files: ['src/**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' }],
      '@typescript-eslint/no-explicit-any': 'warn',
      'no-console': ['warn', { allow: ['warn', 'error', 'info', 'debug', 'log'] }],
    },
  },
  {
    // Client components may not reach into the data/domain layer directly. Files that hold a
    // `'use client'` directive are client modules by definition; server helpers live in .ts
    // files guarded by `import 'server-only'`.
    files: ['src/app/**/*-form.tsx', 'src/app/**/*-dialog.tsx', 'src/app/**/*-manager.tsx', 'src/app/**/*-actions.tsx', 'src/app/**/*-toolbar.tsx', 'src/app/**/*-flow.tsx', 'src/app/**/*-runner.tsx', 'src/app/**/*-button.tsx', 'src/app/**/*-picker.tsx', 'src/app/**/*-editor.tsx', 'src/app/**/*-panel.tsx', 'src/app/**/*-list.tsx'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@/lib/db', '@/lib/db/*', '@/modules/*', '@/lib/settings/settings-service', '@/server/jobs/*'],
              message:
                'Client-reachable module: call a server action instead. DB/domain code in a client bundle leaks the schema and breaks the boundary.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/modules/**/*.ts', 'src/server/jobs/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [{ group: ['react', 'react-dom', 'next/*'], message: 'Domain code must not depend on React or the Next runtime.' }] },
      ],
    },
  },
  { files: ['tests/**/*.ts', 'prisma/seed.ts', 'src/lib/logging/logger.ts'], rules: { 'no-console': 'off' } },
];
