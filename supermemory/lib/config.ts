import { execFileSync } from 'node:child_process'

export const DEFAULT_BASE_URL = 'https://api.supermemory.ai'

/** An error whose message is safe to show: it never carries a key, a URL or conversation text. */
export class SafeError extends Error {}

export type Env = Record<string, string | undefined>

export interface Config {
	apiKey: string | null
	keySource: string | null
	/** Why memory is off, when it is. */
	problem: string | null
	baseUrl: string
	recall: boolean
	capture: boolean
	showRecall: boolean
}

export function flag(value: string | undefined, fallback: boolean): boolean {
	const v = value?.trim().toLowerCase()
	if (v === 'true' || v === '1' || v === 'yes' || v === 'on') return true
	if (v === 'false' || v === '0' || v === 'no' || v === 'off') return false
	return fallback
}

/** The key travels with every request, so plain HTTP is only accepted for a local server. */
function parseBaseUrl(value: string | undefined): string | null {
	if (!value?.trim()) return DEFAULT_BASE_URL
	try {
		const url = new URL(value.trim())
		const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
		if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) return null
		if (url.username || url.password || url.search || url.hash) return null
		return url.href.replace(/\/+$/, '')
	} catch {
		return null
	}
}

export const ACCOUNT_SOURCE = 'your Amp account'

/**
 * Asks the Amp CLI for the key stored in the user's account, so one entry serves every machine
 * that is logged in. Amp only gives back entries stored as an environment variable: a secret
 * cannot be read, and reaches orbs and runners only.
 */
export function keyFromAmpAccount(env: Env): string | null {
	try {
		const value = execFileSync('amp', ['secrets', 'get', 'SUPERMEMORY_API_KEY', '--user'], {
			env: env as NodeJS.ProcessEnv,
			encoding: 'utf8',
			timeout: 6000,
			stdio: ['ignore', 'pipe', 'ignore'],
			// On Windows the CLI can be a .cmd file, which only a shell can start. Every argument is fixed.
			shell: process.platform === 'win32',
			windowsHide: true,
		})
		return value.trim() || null
	} catch {
		// Not logged in, offline, no such entry, or stored as a secret.
		return null
	}
}

/**
 * The key and server come from the environment, then the key from the user's Amp account. They
 * never come from files in a repository.
 */
export function loadConfig(env: Env, fromAccount: (env: Env) => string | null = keyFromAmpAccount): Config {
	const variable = ['SUPERMEMORY_API_KEY', 'SUPERMEMORY_CC_API_KEY'].find((name) => env[name]?.trim()) ?? null
	const stored = variable || !flag(env.SUPERMEMORY_AMP_ACCOUNT, true) ? null : fromAccount(env)
	const keySource = variable ?? (stored ? ACCOUNT_SOURCE : null)
	const key = variable ? env[variable]!.trim() : stored
	const baseUrl = parseBaseUrl(env.SUPERMEMORY_API_URL)
	const problem = !key
		? 'no key found: set SUPERMEMORY_API_KEY in this machine\'s environment, or store it in your Amp account as an environment variable (an Amp secret only reaches orbs and runners)'
		: !/^[\x21-\x7e]+$/.test(key)
			? `${keySource} contains spaces, line breaks or non-ASCII characters`
			: !baseUrl
				? 'SUPERMEMORY_API_URL must be a plain https URL'
				: null
	return {
		apiKey: problem ? null : key,
		keySource,
		problem,
		baseUrl: baseUrl ?? DEFAULT_BASE_URL,
		recall: flag(env.SUPERMEMORY_RECALL, true),
		capture: flag(env.SUPERMEMORY_CAPTURE, true),
		showRecall: flag(env.SUPERMEMORY_SHOW_RECALL, false),
	}
}
