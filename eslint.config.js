import js from '@eslint/js';
import svelte from 'eslint-plugin-svelte';
import globals from 'globals';
import ts from 'typescript-eslint';

export default ts.config(
	{
		ignores: [
			'vendor/',
			'reference/',
			'target/',
			'.toolchain/',
			'packages/convert/wasm/',
			'site/build/',
			'site/.svelte-kit/',
			'site/.wrangler/',
			'site/test-results/'
		]
	},
	js.configs.recommended,
	...ts.configs.strict,
	...svelte.configs.recommended,
	{
		languageOptions: { globals: { ...globals.browser, ...globals.node } },
		rules: {
			// TypeScript already checks this, and knows the types ESLint does not.
			'no-undef': 'off',
			// The site is served from the root of its domain.
			'svelte/no-navigation-without-resolve': 'off'
		}
	},
	{
		files: ['**/*.svelte', '**/*.svelte.ts'],
		languageOptions: { parserOptions: { parser: ts.parser } }
	},
	{
		files: ['**/tests/**', '**/e2e/**'],
		rules: { '@typescript-eslint/no-non-null-assertion': 'off' }
	},
	{
		files: ['packages/convert/**'],
		rules: {
			'no-restricted-imports': [
				'error',
				{ patterns: ['svelte', 'svelte/*', '@sveltejs/*', '$app/*'] }
			]
		}
	}
);
