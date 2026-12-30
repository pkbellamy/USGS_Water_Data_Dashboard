import js from '@eslint/js';
import globals from 'globals';

export default [
    { ignores: ['dist/', 'public/', 'test-results/', 'playwright-report/', 'CLAUDE-SECURITY-*/'] },
    js.configs.recommended,
    {
        languageOptions: { globals: globals.browser },
        rules: { 'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_', ignoreRestSiblings: true }] },
    },
    {
        files: ['*.config.js', 'scripts/**', 'e2e/**', 'tests/**'],
        languageOptions: { globals: globals.node },
    },
];
