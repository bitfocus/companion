// @ts-check

import eslint from '@eslint/js'
import pluginQuery from '@tanstack/eslint-plugin-query'
import neslint from 'eslint-plugin-n'
import eslintPluginPrettierRecommended from 'eslint-plugin-prettier/recommended'
import reacteslint from 'eslint-plugin-react'
import hookseslint from 'eslint-plugin-react-hooks'
import reactRefreshEslint from 'eslint-plugin-react-refresh'
import storybook from 'eslint-plugin-storybook'
import tseslint from 'typescript-eslint'

// Selectors for `no-restricted-syntax` in webui. Its options are replaced, not merged, by a later config block,
// so each block that needs a different subset composes it from these.
/** @param {string} pattern */
const classNameMatches = (pattern) =>
	`JSXAttribute[name.name='className'] :matches(Literal[value=/${pattern}/], TemplateElement[value.raw=/${pattern}/])`
const restrictFontAwesomeTitle = {
	selector: "JSXOpeningElement[name.name='FontAwesomeIcon'] > JSXAttribute[name.name='title']",
	message: "FontAwesomeIcon's title prop is deprecated and broken. Put the title on a wrapping element instead",
}
const restrictFontAwesomeColor = {
	selector: "JSXOpeningElement[name.name='FontAwesomeIcon'] > JSXAttribute[name.name='color']",
	message: 'Use a text-* colour class from the theme instead of the color prop',
}
const restrictArbitraryClasses = {
	selector: classNameMatches('\\['),
	message: 'Arbitrary Tailwind values are not used. Add a custom class or a theme token instead',
}
const restrictGridClasses = {
	selector: classNameMatches('(^|\\s)(row|col|col-(xs|sm|md|lg|xl|xxl)(-\\d+)?|col-\\d+|offset-\\S+)(\\s|$)'),
	message: 'Use Grid.Row / Grid.Col from ~/Components/Grid.js instead of grid classes',
}

export default [
	// setup the parser first
	{
		languageOptions: {
			parser: tseslint.parser,
			parserOptions: {
				projectService: true,
				tsconfigRootDir: import.meta.dirname,
			},
		},
	},

	{
		...neslint.configs['flat/recommended-script'],
		ignores: [...(neslint.configs['flat/recommended-script'].ignores ?? []), 'webui/**/*', 'launcher-ui/**/*'],
	},
	{
		// extends: commonExtends,
		plugins: {
			'@typescript-eslint': tseslint.plugin,
		},
		rules: {
			// Default rules to be applied everywhere
			'prettier/prettier': 'error',

			...eslint.configs.recommended.rules,

			'no-console': 'off',

			'@typescript-eslint/no-unused-vars': [
				'error',
				{ argsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_', varsIgnorePattern: '^_(.+)' },
			],
			'no-useless-assignment': 'off',
			'preserve-caught-error': 'off', // Future: Maybe this should be enabled?
			// 'n/no-unsupported-features/es-syntax': ['error', { ignores: ['modules'] }],
			'no-use-before-define': 'off',
			'no-warning-comments': ['error', { terms: ['nocommit', '@nocommit', '@no-commit'] }],
			// 'jest/no-mocks-import': 'off',
		},
		files: ['**/*.ts', '**/*.cts', '**/*.mts', '**/*.tsx'],
	},
	...tseslint.configs.recommendedTypeChecked,
	{
		// disable type-aware linting on JS files
		files: ['**/*.js', '**/*.cjs', '**/*.mjs'],
		...tseslint.configs.disableTypeChecked,
		rules: {
			...tseslint.configs.disableTypeChecked.rules,
			'@typescript-eslint/no-unused-vars': [
				'error',
				{ argsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_', varsIgnorePattern: '^_(.+)' },
			],
		},
	},
	{
		files: ['*.mjs'],
		languageOptions: {
			sourceType: 'module',
		},
	},
	{
		files: ['**/*.tsx', '**/*.ts', '**/*.cts', '**/*.mts'],
		rules: {
			'@typescript-eslint/no-explicit-any': 'off',
			'@typescript-eslint/no-floating-promises': 'error',
			'@typescript-eslint/promise-function-async': 'error',
			'@typescript-eslint/require-await': 'off', // conflicts with 'promise-function-async'
			'@typescript-eslint/consistent-type-imports': 'error',
			'no-duplicate-imports': ['error', { allowSeparateTypeImports: true }],

			/** Disable some annoyingly strict rules from the 'recommended-requiring-type-checking' pack */
			'@typescript-eslint/no-unsafe-assignment': 0,
			'@typescript-eslint/no-unsafe-member-access': 0,
			'@typescript-eslint/no-unsafe-argument': 0,
			'@typescript-eslint/no-unsafe-return': 0,
			'@typescript-eslint/no-unsafe-call': 0,
			'@typescript-eslint/restrict-template-expressions': 0,
			'@typescript-eslint/restrict-plus-operands': 0,
			'@typescript-eslint/no-redundant-type-constituents': 0,
			'@typescript-eslint/no-this-alias': 0, // Needed for some TRPC routers
			/** End 'recommended-requiring-type-checking' overrides */

			'@typescript-eslint/explicit-module-boundary-types': [
				'error',
				{
					allowedNames: [
						'createTrpcRouter', // The router wants to be inferred
						'createTrpcRouterBase', // The router wants to be inferred
					],
				},
			],
		},
	},
	{
		files: ['**/__tests__/**/*', 'companion/test/**/*', 'webui/test/**/*', 'config-tool/test/**/*'],
		rules: {
			'@typescript-eslint/ban-ts-comment': 'off',
			'@typescript-eslint/unbound-method': 'off',
			'@typescript-eslint/explicit-module-boundary-types': 'off',
		},
	},
	{
		files: ['companion/test/integration/modules/src/**/*'],
		rules: {
			// These sources are bundler inputs: the base library is resolved from a per-version
			// scratch install by build-module-fixtures.mts, not from the repo's dependencies
			'n/no-extraneous-import': 'off',
			'n/no-extraneous-require': 'off',
			// The v1 module contract is commonjs
			'@typescript-eslint/no-require-imports': 'off',
		},
	},
	{
		files: ['companion/test/docs-scenarios/modules/src/**/*'],
		rules: {
			// The demo module of the docs is bundled with the base library of the repository root, as a real module
			// bundles its own copy, rather than being a dependency of the companion package
			'n/no-extraneous-import': 'off',
		},
	},
	{
		files: ['e2e/**/*'],
		rules: {
			// @playwright/test is a root devDependency, which this rule doesn't recognise from here
			'n/no-unpublished-import': 'off',
			// playwright resolves fixture dependencies from the destructuring pattern, so an empty
			// pattern is meaningful for fixtures with no dependencies
			'no-empty-pattern': 'off',
			// the app launcher is an entrypoint script, same as companion/lib/main.ts
			'n/no-process-exit': 'off',
		},
	},
	{
		files: ['companion/**/*.ts', 'companion/**/*.js'],
		rules: {
			'n/no-missing-import': [
				'error',
				{
					// The resolver rewrites `.js` subpath imports (stream-json's `./*` -> `./src/*.js` exports map,
					// noise-handshake's plain files) to `.ts` and fails to find a source, so allow those packages.
					allowModules: [
						'@companion-app/shared',
						'@companion-app/satellite-protocol',
						'@companion-module/base',
						'type-fest',
						'stream-json',
						'noise-handshake',
					],
				},
			],
			'n/prefer-node-protocol': 'error',
			'n/no-unsupported-features/node-builtins': [
				'error',
				{
					version: 'current',
					ignores: ['sqlite'],
				},
			],
		},
	},
	{
		files: ['launcher/**/*.ts', 'launcher/**/*.js', 'shared-lib/**/*.ts', 'shared-lib/**/*.js'],
		rules: {
			'n/prefer-node-protocol': 'error',
			'n/no-missing-import': [
				'error',
				{
					// @companion-app/shared resolves to its TS sources during dev/test
					allowModules: ['@companion-app/shared'],
				},
			],
		},
	},
	{
		files: ['satellite-protocol/lib/**/*.ts'],
		ignores: ['satellite-protocol/lib/**/__tests__/**'],
		rules: {
			// The package must stay isomorphic (browser, node, bundlers), so may not use node built-ins
			'no-restricted-imports': [
				'error',
				{
					patterns: [{ group: ['node:*'], message: 'satellite-protocol must not depend on node built-ins' }],
				},
			],
		},
	},
	{
		files: ['config-tool/**/*.ts'],
		rules: {
			// Confusing import issues currently
			'n/no-missing-import': [
				'error',
				{
					allowModules: ['@companion-app/shared'],
				},
			],
		},
	},

	// Add prettier at the end to give it final say on formatting
	eslintPluginPrettierRecommended,
	{
		// But lastly, ensure that we ignore certain paths
		ignores: [
			'**/dist/*',
			'**/build/*',
			'**/docs/*',
			'shared-lib/lib/OpenApi/**/*', // Generated by `yarn build:openapi`
			'webui/src/routeTree.gen.ts', // Generated by the TanStack Router plugin
			'**/node_modules/*',
			'**/electron-output/*',
			'*/vite.config.ts',
			'webui/vitest.config.ts',
			'launcher-ui/vitest.config.ts',
			'vitest.config.ts',
			'html/**/*',
			'bundled-modules/**/*',
			'offline-bundle/**/*',
			// Generated module fixtures (bundles of @companion-module/base at pinned versions)
			'companion/test/integration/modules/fixtures/**/*',
			'companion/test/integration/modules/fixtures-invalid/**/*',
			'tools/**/*',
			'module-local-dev/**/*',
			'webui/public/_deps/**/*',
			'webui/.storybook/**/*',
			'webui/post-install.ts',
			'.yarnrc.yml',
			'.cache/*',
			'companion/lib/Cloud/**/*', // Code is due to be removed soon, not worth fixing lint issues in it
		],
	},
	{
		files: ['eslint.config.*'],
		rules: {
			'n/no-unpublished-import': 'off',
		},
	},

	// The above is mostly copied from https://github.com/bitfocus/companion-module-tools/blob/main/eslint/config.mjs with very little modifications. The below is extra rules that have been added
	{
		files: [
			'webui/**/*.tsx',
			'webui/**/*.jsx',
			'webui/**/*.ts',
			'webui/**/*.js',
			'launcher-ui/**/*.tsx',
			'launcher-ui/**/*.jsx',
			'launcher-ui/**/*.ts',
			'launcher-ui/**/*.js',
		],
		plugins: {
			'react-hooks': hookseslint,
			'react-refresh': reactRefreshEslint,
			react: reacteslint,
		},
		rules: {
			...hookseslint.configs.recommended.rules,
			'react-refresh/only-export-components': [
				'warn',
				{
					extraHOCs: [
						// tanstack router
						'createFileRoute',
						'createRootRoute',
						// mobx
						'observer',
					],
				},
			],
			'@typescript-eslint/only-throw-error': [
				'error',
				{
					allow: [
						{
							from: 'package',
							package: '@tanstack/router-core',
							name: 'Redirect',
						},
					],
				},
			],

			// HACK: temporary rules to suppress errors until we can fix them properly
			'react-hooks/refs': 'off',
			'react-hooks/set-state-in-effect': 'off',
			'react-hooks/preserve-manual-memoization': 'off',
		},
	},
	{
		rules: {
			'@typescript-eslint/no-namespace': 'off',
			'@typescript-eslint/no-duplicate-type-constituents': 'off',
		},
	},

	{
		// launcher-ui has its own components, so this is webui only
		files: ['webui/**/*.tsx', 'webui/**/*.jsx'],
		ignores: ['**/__tests__/**', '**/*.stories.tsx'],
		rules: {
			'no-restricted-syntax': [
				'error',
				restrictFontAwesomeTitle,
				restrictFontAwesomeColor,
				restrictArbitraryClasses,
				restrictGridClasses,
			],
			'no-restricted-globals': [
				'error',
				...['alert', 'confirm', 'prompt'].map((name) => ({
					name,
					message: 'Use <GenericConfirmModal> or a notification instead of a blocking browser dialog',
				})),
			],
			'no-restricted-properties': [
				'error',
				...['alert', 'confirm', 'prompt'].map((property) => ({
					object: 'window',
					property,
					message: 'Use <GenericConfirmModal> or a notification instead of a blocking browser dialog',
				})),
			],
			'react/forbid-elements': [
				'error',
				{
					forbid: [
						{ element: 'button', message: 'Use <Button> from ~/Components/Button.js instead' },
						{ element: 'input', message: 'Use one of the *InputField components, or <FileInputButton>, instead' },
						{ element: 'label', message: 'Use <FormLabel> from ~/Components/Form.js instead' },
						{ element: 'form', message: 'Use <Form> from ~/Components/Form.js instead' },
						{ element: 'table', message: 'Use <Table> from ~/Components/Table.js instead' },
						{
							element: 'textarea',
							message: 'Use <TextInputField multiline> from ~/Components/TextInputField.js instead',
						},
						{ element: 'select', message: 'Use <DropdownInputField> from ~/Components/DropdownInputField.js instead' },
						{ element: 'progress', message: 'Use <ProgressBar> from ~/Components/ProgressBar.js instead' },
						{ element: 'dialog', message: 'Use <Modal> from ~/Components/Modal.js instead' },
					],
				},
			],
		},
	},
	{
		// The grid components themselves
		files: ['webui/src/Components/**/*.tsx'],
		ignores: ['**/__tests__/**', '**/*.stories.tsx'],
		rules: {
			'no-restricted-syntax': ['error', restrictFontAwesomeTitle, restrictFontAwesomeColor, restrictArbitraryClasses],
		},
	},
	...pluginQuery.configs['flat/recommended'].map((config) => ({
		...config,
		files: ['webui/**/*.tsx', 'webui/**/*.jsx', 'webui/**/*.ts', 'webui/**/*.js'],
	})),
	...storybook.configs['flat/recommended'],
]
