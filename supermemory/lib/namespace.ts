import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstat, readFile, realpath } from 'node:fs/promises'
import path from 'node:path'
import { flag, SafeError, type Env } from './config'

/**
 * Resolves the same namespace as Supermemory's Claude Code plugin (0.4.x), so both agents share
 * one memory per repository. test/namespace.test.ts compares the two implementations.
 */
export interface Project {
	namespace: string
	name: string
	identity: string
	source: 'project config' | 'SUPERMEMORY_REPO_TAG' | 'git remote' | 'directory path'
}

const VALID_NAMESPACE = /^[a-zA-Z0-9_:-]{1,100}$/

function git(cwd: string, ...args: string[]): Promise<string | null> {
	return new Promise((resolve, reject) => {
		execFile('git', args, { cwd, encoding: 'utf8', timeout: 5000 }, (error, stdout) => {
			if (!error) resolve(stdout.trim() || null)
			// Git answered "no", or is not installed. Anything else, such as a timeout, must not be
			// taken for "no remote", because that would silently select another namespace.
			else if (typeof error.code === 'number' || (error.code as unknown) === 'ENOENT') resolve(null)
			else reject(new SafeError('git did not answer, so the project is unknown'))
		})
	})
}

const shortHash = (value: string) => createHash('sha256').update(value).digest('hex').slice(0, 16)

/** Reduces SSH and HTTPS forms of a remote, with or without credentials, to `host/owner/repo`. */
export function normalizeRemote(remote: string): string | null {
	const raw = remote.trim()
	if (!raw) return null
	let value: string
	if (/^[a-z][a-z\d+.-]*:\/\//i.test(raw)) {
		try {
			const url = new URL(raw)
			value =
				url.protocol === 'file:'
					? `file:${decodeURIComponent(url.pathname)}`
					: `${url.hostname.toLowerCase()}${url.port ? `:${url.port}` : ''}/${url.pathname.replace(/^\/+/, '')}`
		} catch {
			value = raw
		}
	} else {
		const scp = raw.match(/^(?:[^@/]+@)?([^:]+):(.+)$/)
		value = scp ? `${scp[1]!.toLowerCase()}/${scp[2]}` : `file:${path.resolve(raw)}`
	}
	return value
		.replace(/[?#].*$/, '')
		.replace(/\/+$/, '')
		.replace(/\.git$/i, '')
		.replace(/\/{2,}/g, '/')
		.toLowerCase()
}

function remoteName(remote: string): string | null {
	// A query string can hold a token, and this name is uploaded as metadata.
	const value = remote.replace(/[?#].*$/, '').replace(/\/+$/, '').replace(/\.git$/i, '')
	return value.slice(Math.max(value.lastIndexOf('/'), value.lastIndexOf(':')) + 1) || null
}

function slug(name: string): string {
	const value = name
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '_')
		.replace(/^_|_$/g, '')
	return value.slice(0, 72).replace(/_+$/, '') || 'unknown'
}

/** The main checkout for a linked worktree, unless worktrees are isolated; null outside git. */
async function findRoot(cwd: string, isolateWorktrees: boolean): Promise<string | null> {
	if (!isolateWorktrees) {
		const common = await git(cwd, 'rev-parse', '--git-common-dir')
		if (!common) return null
		const resolved = path.resolve(cwd, common)
		if (common !== '.git' && path.basename(resolved) === '.git' && !resolved.includes(`${path.sep}.git${path.sep}`)) {
			return path.dirname(resolved)
		}
	}
	return git(cwd, 'rev-parse', '--show-toplevel')
}

/**
 * The Claude Code plugin always honours this file. Here it needs SUPERMEMORY_TRUST_REPO_CONFIG,
 * because a cloned repository could otherwise name another project's namespace and read, write or
 * delete its memories.
 */
async function configuredNamespace(root: string): Promise<string | null> {
	try {
		const file = path.join(root, '.claude', '.supermemory-claude', 'config.json')
		const info = await lstat(file)
		if (!info.isFile() || info.size > 65_536) return null
		const config = JSON.parse(await readFile(file, 'utf8'))
		return config?.namespace || config?.repoContainerTag || null
	} catch {
		return null
	}
}

export async function resolveProject(
	cwd: string,
	env: Env,
): Promise<Project> {
	const isolate = env.SUPERMEMORY_ISOLATE_WORKTREES === 'true'
	const root = (await findRoot(cwd, isolate)) ?? path.resolve(cwd)
	const origin = await git(root, 'remote', 'get-url', 'origin')
	// The repository controls this value, and the patterns below are slow on absurd ones.
	const remote = origin && origin.length <= 2000 ? origin : null
	const normalized = remote ? normalizeRemote(remote) : null
	const name = (remote && remoteName(remote)) || path.basename(root) || 'unknown'
	const usesRemote = Boolean(normalized) && !isolate
	const identity = shortHash(usesRemote ? normalized! : `path:${await realpath(root).catch(() => root)}`)

	const configured = flag(env.SUPERMEMORY_TRUST_REPO_CONFIG, false) ? await configuredNamespace(root) : null
	const fromEnv = env.SUPERMEMORY_REPO_TAG
	const namespace = configured || fromEnv || `repo_${slug(name)}__${identity}`
	if (typeof namespace !== 'string' || !VALID_NAMESPACE.test(namespace)) {
		throw new SafeError('Invalid Supermemory namespace: use 1-100 letters, digits, "_", "-" or ":"')
	}
	return {
		namespace,
		name,
		identity,
		source: configured
			? 'project config'
			: fromEnv
				? 'SUPERMEMORY_REPO_TAG'
				: usesRemote
					? 'git remote'
					: 'directory path',
	}
}
