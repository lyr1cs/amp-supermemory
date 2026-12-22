import type { ThreadMessage } from '@ampcode/plugin'
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { ApiError, RejectedError } from './api'
import { clean, stripInjected, stripPrivate } from './privacy'

const MAX_PENDING_CHARS = 200_000
const MAX_AGE_MS = 30 * 86_400_000
/** A file this old is taken over even if its process id is alive: ids are reused, above all in containers. */
const STALE_MS = 86_400_000

export interface Destination {
	namespace: string
	threadID: string
	metadata: Record<string, string>
}
export type Send = (destination: Destination, content: string) => Promise<unknown>

/** The server will never accept this content, so retrying it would only block later turns. */
const isRejected = (error: unknown) =>
	error instanceof RejectedError || (error instanceof ApiError && [400, 413, 422].includes(error.status))

/** Sends turns in order and one per request, so a retry repeats an identical document. */
async function sendAll(turns: string[], destination: Destination, send: Send, onProgress: () => void): Promise<number> {
	let rejected = 0
	while (turns.length > 0) {
		try {
			await send(destination, turns[0]!)
		} catch (error) {
			if (!isRejected(error)) throw error
			rejected++
		}
		turns.shift()
		onProgress()
	}
	return rejected
}

/** Whether the process that wrote a file may still send it. */
function isRunning(pid: number): boolean {
	if (pid === process.pid) return false
	try {
		process.kill(pid, 0)
		return true
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === 'EPERM'
	}
}

/**
 * Turns waiting to be uploaded, already cleaned. They are mirrored to an owner-only file until
 * they are sent, so a crash or restart does not lose them. File names end in
 * `.<pid>.<token>.json`: each plugin instance writes its own files, and takes over those of
 * processes that have ended.
 */
export class Outbox {
	private readonly suffix = `.${process.pid}.${randomUUID().slice(0, 8)}.json`
	private recovering = false

	/** `account` identifies the server and key, so turns never reach a different account. */
	constructor(
		private readonly directory: string,
		private readonly account: string,
	) {}

	fileFor(threadID: string): string {
		return path.join(this.directory, threadID.replace(/[^\w-]/g, '_').slice(0, 100) + this.suffix)
	}

	/** Best effort: without a working disk the turns are still in memory. */
	write(file: string, destination: Destination, turns: string[]): void {
		try {
			if (turns.length === 0) return rmSync(file, { force: true })
			mkdirSync(this.directory, { recursive: true, mode: 0o700 })
			writeFileSync(`${file}.tmp`, JSON.stringify({ account: this.account, destination, turns }), { mode: 0o600 })
			renameSync(`${file}.tmp`, file)
		} catch {}
	}

	/** Sends what ended processes left behind, one run at a time. */
	async recover(send: Send): Promise<void> {
		if (this.recovering) return
		this.recovering = true
		try {
			for (const name of readdirSync(this.directory)) await this.recoverFile(name, send)
		} catch {
			// No directory yet, or the server is unavailable. The next prompt tries again.
		} finally {
			this.recovering = false
		}
	}

	private async recoverFile(name: string, send: Send): Promise<void> {
		const file = path.join(this.directory, name)
		const pid = Number(name.match(/\.(\d+)\.[\w-]+\.json(?:\.tmp)?$/)?.[1])
		// Files this instance took over earlier but could not send are retried.
		const mine = name.endsWith(this.suffix)
		if (!pid) return
		let age: number
		let content: { account: string; destination: Destination; turns: string[] }
		try {
			age = Date.now() - statSync(file).mtimeMs
			if (mine ? !name.startsWith('recovered-') : isRunning(pid) && age < STALE_MS) return
			if (name.endsWith('.tmp') || age > MAX_AGE_MS) return rmSync(file, { force: true })
			content = JSON.parse(readFileSync(file, 'utf8'))
		} catch {
			// Unreadable. Files are written whole, so this one is damaged.
			return rmSync(file, { force: true })
		}
		const valid =
			typeof content?.account === 'string' &&
			typeof content.destination?.namespace === 'string' &&
			typeof content.destination.threadID === 'string' &&
			Array.isArray(content.turns) &&
			content.turns.every((turn) => typeof turn === 'string')
		if (!valid) return rmSync(file, { force: true })
		if (content.account !== this.account) return
		const claimed = mine ? file : this.fileFor(`recovered-${randomUUID().slice(0, 8)}`)
		try {
			// Only one process can win this rename.
			renameSync(file, claimed)
		} catch {
			return
		}
		const { destination, turns } = content
		await sendAll(turns, destination, send, () => this.write(claimed, destination, turns))
	}
}

/** The unsent conversation of one thread. */
export class Transcript {
	private readonly seen = new Set<string>()
	private readonly file: string
	private readonly turns: string[] = []
	private sending = false
	private hidden = false

	constructor(
		threadID: string,
		private readonly outbox: Outbox,
	) {
		this.file = outbox.fileFor(threadID)
	}

	/**
	 * Adds one turn: user and assistant text only, without tool calls, tool results or
	 * thinking. Returns how many older turns were dropped to stay within the size limit.
	 */
	add(messages: readonly ThreadMessage[]): number {
		const lines: string[] = []
		for (const message of messages) {
			if (message.role === 'info') continue
			const text = (message.content as { type: string; text?: string }[])
				.filter((block) => block.type === 'text' && block.text)
				.map((block) => block.text)
				.join('\n')
			if (!text.trim()) continue
			// Legacy threads number their messages, so an id alone may not identify one.
			const key = `${message.id}:${createHash('sha256').update(text).digest('hex').slice(0, 16)}`
			if (this.seen.has(key)) continue
			this.seen.add(key)

			// Replies can repeat what a <private> block said, so they are left out until the next prompt.
			if (message.role === 'user') this.hidden = stripPrivate(stripInjected(text)).found
			else if (this.hidden) continue
			const cleaned = clean(text)
			if (cleaned && cleaned !== '[PRIVATE]') lines.push(`${message.role}: ${cleaned}`)
		}
		if (lines.length === 0) return 0
		this.turns.push(lines.join('\n\n').slice(0, MAX_PENDING_CHARS))
		let size = this.turns.reduce((sum, turn) => sum + turn.length, 0)
		// The turn being uploaded and the newest one always stay.
		const first = this.sending ? 1 : 0
		let dropped = 0
		while (size > MAX_PENDING_CHARS && this.turns.length > first + 1) {
			size -= this.turns.splice(first, 1)[0]!.length
			dropped++
		}
		return dropped
	}

	/** True when nothing is waiting, so this object can be discarded. */
	get idle(): boolean {
		return this.turns.length === 0
	}

	persist(destination: Destination): void {
		if (!this.idle) this.outbox.write(this.file, destination, this.turns)
	}

	/** Returns how many turns the server refused for good. Throws when a retry could succeed. */
	async flush(destination: Destination, send: Send): Promise<number> {
		this.sending = true
		try {
			return await sendAll(this.turns, destination, send, () => this.outbox.write(this.file, destination, this.turns))
		} finally {
			this.sending = false
		}
	}
}
