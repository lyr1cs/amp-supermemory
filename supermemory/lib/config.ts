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

/** The key and server come from the environment only, never from files in a repository. */
export function loadConfig(env: Env): Config {
	const keySource = ['SUPERMEMORY_API_KEY', 'SUPERMEMORY_CC_API_KEY'].find((name) => env[name]?.trim()) ?? null
	const key = keySource && env[keySource]!.trim()
	const baseUrl = parseBaseUrl(env.SUPERMEMORY_API_URL)
	const problem = !key
		? 'set SUPERMEMORY_API_KEY to turn memory on'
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
