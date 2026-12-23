import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import plugin from '../supermemory/index'

export const tempDir = () => realpathSync(mkdtempSync(path.join(tmpdir(), 'amp-sm-')))

export interface Call {
	method: string
	path: string
	auth: string | null
	body: any
}

/** Local stand-in for the v5 API. `respond` may override any reply. */
export function mockApi(respond: (call: Call) => Response | Promise<Response> | undefined = () => undefined) {
	const calls: Call[] = []
	const server = Bun.serve({
		port: 0,
		hostname: '127.0.0.1',
		async fetch(request) {
			const call = {
				method: request.method,
				path: new URL(request.url).pathname,
				auth: request.headers.get('authorization'),
				body: await request.json(),
			}
			calls.push(call)
			const custom = await respond(call)
			if (custom) return custom
			if (call.path.endsWith('/profile')) return Response.json({ profile: { static: [], dynamic: [], buckets: {} } })
			if (call.path.endsWith('/search')) return Response.json({ results: [], searchTime: 1 })
			if (call.path.endsWith('/document')) return Response.json({ id: 'doc', status: 'queued' })
			return Response.json({ count: 0, errors: [], matches: [] })
		},
	})
	return { calls, url: `http://127.0.0.1:${server.port}`, stop: () => server.stop(true), to: (r: string) => calls.filter((c) => c.path.endsWith(`/${r}`)) }
}

export const memory = (id: string, text: string) => ({ id, memory: text, similarity: 0.9 })
export const user = (id: string, text: string) => ({ role: 'user', id, content: [{ type: 'text', text }] })
export const assistant = (id: string, text: string) => ({ role: 'assistant', id, content: [{ type: 'text', text }] })

export function load(env: Record<string, string | undefined>, root: string | null = tempDir(), cache = tempDir()) {
	const handlers: Record<string, (event: any, ctx: any) => Promise<any>> = {}
	const tools: Record<string, any> = {}
	const commands: Record<string, (ctx: any) => Promise<void>> = {}
	const notices: string[] = []
	const logs: string[] = []
	const ctx = { ui: { notify: async (message: string) => void notices.push(message) } }
	const saved = { ...process.env }
	for (const key of Object.keys(process.env)) if (key.startsWith('SUPERMEMORY_')) delete process.env[key]
	// The real Amp CLI would answer with the developer's own key.
	Object.assign(process.env, { SUPERMEMORY_AMP_ACCOUNT: 'off' }, env)
	plugin({
		logger: { log: (...args: unknown[]) => void logs.push(args.join(' ')) },
		system: { workspaceRoot: root && pathToFileURL(root), cacheDirectory: cache },
		// As observed in Amp: without a workspace, the plugin shell starts in the plugin's directory.
		$: async () => ({ exitCode: 0, stdout: `${import.meta.dir}\n`, stderr: '' }),
		helpers: { filePathFromURI: (uri: URL) => fileURLToPath(uri) },
		on: (name: string, handler: any) => void (handlers[name] = handler),
		registerTool: (tool: any) => void (tools[tool.name] = tool),
		registerCommand: (id: string, _: unknown, handler: any) => void (commands[id] = handler),
	} as any)
	for (const key of ['SUPERMEMORY_AMP_ACCOUNT', ...Object.keys(env)]) delete process.env[key]
	Object.assign(process.env, saved)
	const thread = { id: 'T-1' }
	return {
		root, cache, tools, commands, notices, logs, ctx,
		start: (message: string, id = 'T-1', extra = {}) => handlers['agent.start']!({ thread: { ...thread, id }, message, id: 'M-x', ...extra }, ctx),
		end: (messages: any[], status = 'done', id = 'T-1') =>
			handlers['agent.end']!({ thread: { ...thread, id }, message: '', id: 'M-x', status, messages }, ctx),
	}
}
