import { SafeError, type Config } from './config'

/** Client for the Supermemory v5 routes this plugin uses. */
export interface Fact {
	id: string
	text: string
}

const ACCEPTED = new Set(['unknown', 'queued', 'extracting', 'chunking', 'embedding', 'indexing', 'done'])

const SUPPORTING_CONTEXT = `Shared memory for coding agents working in one software repository.
Keep what a teammate would still need weeks later: user preferences, accepted decisions and their reasons, architecture, conventions, setup steps, root causes and fixes, unfinished work.
Write each fact so it stands alone. Condense assistant replies into outcomes.
Skip transient state git already tracks, raw command output, step-by-step chatter, and suggestions the user did not accept.`

export class ApiError extends SafeError {
	constructor(readonly status: number) {
		super(`Supermemory returned HTTP ${status}`)
	}
}

/** The connection failed before any answer. Only the error's code is kept, never its message. */
export class NetworkError extends SafeError {
	constructor(error: unknown) {
		const code = String((error as { code?: unknown })?.code ?? (error as Error)?.name ?? '')
		super(`Supermemory could not be reached${/^[A-Za-z_]{1,40}$/.test(code) ? ` (${code})` : ''}`)
	}
}

/** The server answered, and will not take this content however often it is sent. */
export class RejectedError extends SafeError {}

export class Supermemory {
	constructor(private readonly config: Pick<Config, 'baseUrl'> & { apiKey: string }) {}

	private async request(method: string, namespace: string, route: string, body: unknown, timeoutMs: number) {
		const signal = AbortSignal.timeout(timeoutMs)
		try {
			return await this.attempt(method, namespace, route, body, signal)
		} catch (error) {
			// A dropped connection is usually gone on the next try. Timeouts and answers are final.
			if (error instanceof SafeError || signal.aborted) throw error
			await new Promise((resolve) => setTimeout(resolve, 300))
			return await this.attempt(method, namespace, route, body, signal).catch((again) => {
				throw again instanceof SafeError || signal.aborted ? again : new NetworkError(again)
			})
		}
	}

	private async attempt(method: string, namespace: string, route: string, body: unknown, signal: AbortSignal) {
		const response = await fetch(`${this.config.baseUrl}/ns/${encodeURIComponent(namespace)}/${route}`, {
			method,
			headers: {
				Authorization: `Bearer ${this.config.apiKey}`,
				'Content-Type': 'application/json',
				'x-sm-source': 'amp',
			},
			body: JSON.stringify(body),
			redirect: 'error',
			signal,
		})
		// The error body can echo the request, so only the status is reported.
		if (!response.ok) throw new ApiError(response.status)
		return (await response.json()) as any
	}

	async profile(namespace: string, timeoutMs = 4000): Promise<{ stable: Fact[]; recent: Fact[] }> {
		const { profile } = await this.request('POST', namespace, 'profile', {}, timeoutMs)
		return { stable: facts(profile?.static), recent: facts(profile?.dynamic) }
	}

	async search(namespace: string, query: string, limit = 15, timeoutMs = 4000): Promise<Fact[]> {
		const body = { query, searchMode: 'memories', threshold: 0.55, limit, rerank: 'none', rewriteQuery: false }
		const response = await this.request('POST', namespace, 'search', body, timeoutMs)
		return facts(response?.results)
	}

	/** Repeating an id appends to that document. */
	async add(
		namespace: string,
		content: string,
		options: { id?: string; metadata: Record<string, string>; timeoutMs?: number },
	): Promise<string> {
		const body = {
			content,
			...(options.id ? { id: options.id } : {}),
			supportingContext: SUPPORTING_CONTEXT,
			metadata: { sm_source: 'amp', ...options.metadata },
			taskType: 'memory',
			dreaming: 'dynamic',
		}
		const result = await this.request('POST', namespace, 'document', body, options.timeoutMs ?? 25_000)
		if (result?.status === 'failed') throw new RejectedError('Supermemory could not process the document')
		if (typeof result?.id !== 'string' || !ACCEPTED.has(result.status)) {
			throw new SafeError('Supermemory did not accept the document')
		}
		return result.id
	}

	async forget(namespace: string, id: string): Promise<string[]> {
		const result = await this.request('DELETE', namespace, 'memories', { ids: [id] }, 10_000)
		if (result?.errors?.length > 0) throw new SafeError('Supermemory could not forget this memory')
		return facts(result?.matches).map((match) => match.text)
	}
}

function facts(items: unknown): Fact[] {
	if (!Array.isArray(items)) return []
	return items
		.map((item) => ({ id: String(item?.id ?? ''), text: item?.memory }))
		.filter((fact): fact is Fact => typeof fact.text === 'string' && fact.text.trim() !== '')
}
