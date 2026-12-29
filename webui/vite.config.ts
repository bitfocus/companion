import fs from 'fs'
import path from 'path'
import { sentryVitePlugin } from '@sentry/vite-plugin'
import tailwindcss from '@tailwindcss/vite'
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import legacyPlugin from '@vitejs/plugin-legacy'
import reactPlugin from '@vitejs/plugin-react'
import postcssCustomMedia from 'postcss-custom-media'
import { defaultClientConditions, defineConfig, loadEnv } from 'vite'
import { recordLicenseInputs } from '../tools/licenses/vite-plugin.mts'
import { normalizeBasePath } from '../tools/webui-dev-utils.js'
import postcssWrapLayer from './postcss-wrap-layer.mjs'

const buildFile = fs
	.readFileSync(path.join(import.meta.dirname, '../BUILD'))
	.toString()
	.trim()

/**
 * Parse --base argument from command line
 * This is a horrible hack, but Vite does not provide a way to access the base path directly from the config.
 */
function getBaseFromArgs(): string {
	// Handle --base=value format
	const baseEqualArg = process.argv.find((arg) => arg.startsWith('--base='))
	if (baseEqualArg) {
		return baseEqualArg.split('=')[1]
	}

	// Handle --base value format
	const baseIndex = process.argv.findIndex((arg) => arg === '--base')
	if (baseIndex !== -1 && baseIndex + 1 < process.argv.length) {
		return process.argv[baseIndex + 1]
	}

	return '/'
}

const normalizedBase = normalizeBasePath(getBaseFromArgs())

export default defineConfig(({ mode }) => {
	// Load all vars (no prefix filter) from the workspace root .env files
	const env = loadEnv(mode, path.join(import.meta.dirname, '..'), '')

	// UPSTREAM_URL takes precedence; fall back to COMPANION_APP_PORT, then the default
	const upstreamUrl =
		env.UPSTREAM_URL ?? (env.COMPANION_APP_PORT ? `127.0.0.1:${env.COMPANION_APP_PORT}` : '127.0.0.1:8000')

	return {
		define: {
			// Matches the backend's appBuild, for the webui build check (see shared-lib WebuiBuildCheck.ts)
			__COMPANION_BUILD__: JSON.stringify(buildFile.replace(/^-/, '')),
		},
		publicDir: 'public',
		// This changes the out put dir from dist to build
		// comment this out if that isn't relevant for your project
		build: {
			outDir: 'build',
			chunkSizeWarningLimit: 1 * 1000 * 1000, // Disable warning about large chunks
			sourcemap: true,
			cssCodeSplit: false, // emit a single stylesheet rather than per-chunk CSS
			cssMinify: 'esbuild', // default (lightningcss) downlevels properties in a way that breaks backwards compatibility
		},
		resolve: {
			tsconfigPaths: true,
			// Resolve @companion-app/shared to its raw TypeScript sources (no separate `tsc` emit).
			// Setting conditions replaces the defaults, so re-add them.
			conditions: ['companion:source', ...defaultClientConditions],
		},
		server: {
			port: parseInt(env.COMPANION_UI_PORT || '', 10) || undefined,
			host: env.COMPANION_UI_HOST || undefined,
			allowedHosts: ['bs-local.com'],
			proxy: {
				[`${normalizedBase}/instance`]: {
					target: `http://${upstreamUrl}`,
					xfwd: true, // forward X-Forwarded-For so companion sees the real client ip (not the vite proxy)
					rewrite: (path) => path.slice(normalizedBase.length),
				},
				[`${normalizedBase}/connections/instance`]: {
					target: `http://${upstreamUrl}`,
					xfwd: true, // forward X-Forwarded-For so companion sees the real client ip (not the vite proxy)
					rewrite: (path) => path.slice(normalizedBase.length),
				},
				[`${normalizedBase}/int`]: {
					target: `http://${upstreamUrl}`,
					xfwd: true, // forward X-Forwarded-For so companion sees the real client ip (not the vite proxy)
					rewrite: (path) => path.slice(normalizedBase.length),
				},
				[`${normalizedBase}/api`]: {
					target: `http://${upstreamUrl}`,
					xfwd: true, // forward X-Forwarded-For so companion sees the real client ip (not the vite proxy)
					rewrite: (path) => path.slice(normalizedBase.length),
				},
				[`${normalizedBase}/user-guide`]: {
					// forward to Docusaurus (note: if changing hostname, change it in tools/webui-dev-docs.mts too)
					target: `http://localhost:4000`,
					// also its hot reload websocket, which docusaurus.config.ts serves under /user-guide
					ws: true,
					changeOrigin: true, // not strictly necessary, but probably good practice for "external" servers
					// rewrite: don't rewrite for docusaurus - it testing a base_url use 'yarn dev:docs --base' or manually set env BASE_URL for docusaurus to use
					configure: (proxy) => {
						// Handle ECONNREFUSED errors, by showing the placeholder page (instead of a generic error page)
						const placeholderHtml = fs.readFileSync(path.join(import.meta.dirname, '../docs/placeholder/index.html'))
						proxy.on('error', (err, _req, res) => {
							if ((err as NodeJS.ErrnoException).code !== 'ECONNREFUSED') return
							if ('writeHead' in res) {
								res.writeHead(502, { 'Content-Type': 'text/html' })
								res.end(placeholderHtml)
							}
						})
					},
				},
				[`${normalizedBase}/trpc`]: {
					target: `ws://${upstreamUrl}`,
					ws: true,
					xfwd: true, // forward X-Forwarded-For so companion sees the real client ip (not the vite proxy)
					rewrite: (path) => path.slice(normalizedBase.length),
				},
				[`${normalizedBase}/_deps`]: {
					target: `ws://${upstreamUrl}`,
					ws: true,
					xfwd: true, // forward X-Forwarded-For so companion sees the real client ip (not the vite proxy)
					rewrite: (path) => path.slice(normalizedBase.length),
				},
			},
		},
		plugins: [
			tailwindcss(),
			tanstackRouter({
				virtualRouteConfig: './src/routes/-routes.ts',
				addExtensions: true,
			}),
			reactPlugin(),
			legacyPlugin({
				// Browser floor: Safari 16.4+, Chrome 111+, Firefox 128+. Every browser in it loads ES modules, so the
				// nomodule legacy chunks would never be used; the plugin is only here to inject the polyfills it needs.
				modernTargets: [
					'defaults',
					'not dead',
					'not safari < 16.4',
					'not ios_saf < 16.4',
					'not chrome < 111',
					'not edge < 111',
					'not firefox < 128',
				],
				modernPolyfills: true,
				renderLegacyChunks: false,
			}),
			env.VITE_SENTRY_DSN
				? sentryVitePlugin({
						org: 'bitfocus',
						project: 'companion-ui',
						url: 'https://sentry2.bitfocus.io/',
						release: { name: buildFile },
					})
				: undefined,
			// Rollup has no metafile, so record what this bundle shipped for the license inventory to attribute
			recordLicenseInputs({
				name: 'webui',
				// Not build tooling: vite's module preload polyfill and rolldown's syntax helpers are copied verbatim
				// into the shipped chunks, so their licenses ship with them
				bundlerRuntimePackages: ['vite', 'rolldown'],
			}),
		],
		css: {
			// Resolve @custom-media (shared responsive breakpoints in breakpoints.css) at build time, so
			// component CSS can @media (--bp-*) instead of repeating hard-coded pixel values.
			postcss: {
				// postcssCustomMedia first (resolve @media (--bp-*)), then assign each app CSS file to its
				// cascade layer so Tailwind utilities win without !important (see postcss-wrap-layer.mjs).
				plugins: [postcssCustomMedia(), postcssWrapLayer()],
			},
		},
	}
})
