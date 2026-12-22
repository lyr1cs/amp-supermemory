import { describe, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { resolveProject } from '../supermemory/lib/namespace'
import { tempDir } from './support'

const base = path.join(homedir(), '.claude/plugins/cache/supermemory-plugins/supermemory')
const version = existsSync(base) ? readdirSync(base).sort((a, b) => Bun.semver.order(a, b)).at(-1) : undefined
const official = version && path.join(base, version, 'hooks/lib/container-tag.js')

/** Runs Claude's own resolver in a fresh process, because it caches per directory. */
const claude = (cwd: string, env: Record<string, string> = {}) =>
	execFileSync('node', ['-e', `const t=require(${JSON.stringify(official)});process.stdout.write(t.getNamespace(process.argv[1]))`, cwd], {
		encoding: 'utf8',
		env: { PATH: process.env.PATH!, HOME: process.env.HOME!, ...env },
	})
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'pipe' })

describe.skipIf(!official)('matches the Claude Code plugin', () => {
	for (const remote of [
		'https://github.com/acme/Widget.git',
		'git@github.com:acme/widget.git',
		'ssh://git@github.com:22/acme/widget',
		'https://user:pw@gitlab.example.com:8443/a/b//c.git/',
		'work-host:team/My.Repo--Name_.git',
		'/srv/git/local repo.git',
		'file:///srv/git/some%20repo.git',
		'https://github.com/x/项目.git',
		'https://github.com/x/__a__.git',
		`https://github.com/x/${'long-name-'.repeat(12)}.git`,
	]) {
		test(remote.slice(0, 60), async () => {
			const dir = tempDir()
			git(dir, 'init', '-q')
			git(dir, 'remote', 'add', 'origin', remote)
			expect((await resolveProject(dir, {})).namespace).toBe(claude(dir))
		})
	}

	test('plain directory, repository without a remote, subdirectory, worktree, config and env', async () => {
		const plain = tempDir()
		expect((await resolveProject(plain, {})).namespace).toBe(claude(plain))

		const repo = tempDir()
		git(repo, 'init', '-q')
		git(repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'x')
		const sub = path.join(repo, 'a/b')
		mkdirSync(sub, { recursive: true })
		const tree = path.join(tempDir(), 'tree')
		git(repo, 'worktree', 'add', '-q', tree)
		for (const env of [{}, { SUPERMEMORY_ISOLATE_WORKTREES: 'true' }, { SUPERMEMORY_REPO_TAG: 'shared' }] as Record<string, string>[]) {
			for (const dir of [repo, sub, tree]) expect((await resolveProject(dir, env)).namespace).toBe(claude(dir, env))
		}

		mkdirSync(path.join(repo, '.claude/.supermemory-claude'), { recursive: true })
		writeFileSync(path.join(repo, '.claude/.supermemory-claude/config.json'), '{"repoContainerTag":"from_config"}')
		const trusted = { SUPERMEMORY_REPO_TAG: 'shared', SUPERMEMORY_TRUST_REPO_CONFIG: 'true' }
		expect((await resolveProject(sub, trusted)).namespace).toBe('from_config')
		expect(claude(sub, { SUPERMEMORY_REPO_TAG: 'shared' })).toBe('from_config')
	})
})

test('a repository cannot choose its namespace unless trusted', async () => {
	const dir = tempDir()
	mkdirSync(path.join(dir, '.claude/.supermemory-claude'), { recursive: true })
	const file = path.join(dir, '.claude/.supermemory-claude/config.json')
	writeFileSync(file, '{"namespace":"repo_victim__0000000000000000"}')
	expect((await resolveProject(dir, {})).source).toBe('directory path')
	expect((await resolveProject(dir, { SUPERMEMORY_REPO_TAG: 'mine' })).namespace).toBe('mine')
	rmSync(file)
	symlinkSync('/dev/zero', file)
	expect((await resolveProject(dir, { SUPERMEMORY_TRUST_REPO_CONFIG: 'true' })).source).toBe('directory path')
})

test('a git timeout is an error, not a different namespace', async () => {
	const bin = tempDir()
	writeFileSync(path.join(bin, 'git'), '#!/bin/sh\nexec sleep 20\n', { mode: 0o755 })
	const before = process.env.PATH
	process.env.PATH = `${bin}:${before}`
	try {
		await expect(resolveProject(tempDir(), {})).rejects.toThrow('git did not answer')
	} finally {
		process.env.PATH = before
	}
}, 10_000)

test('a token in the remote URL is not used as a name', async () => {
	const dir = tempDir()
	git(dir, 'init', '-q')
	git(dir, 'remote', 'add', 'origin', 'https://git.example.com/a/repo.git?private_token=FAKEtok12345678')
	expect(JSON.stringify(await resolveProject(dir, {}))).not.toContain('FAKEtok')
	git(dir, 'remote', 'set-url', 'origin', `https://x/${'/'.repeat(200_000)}b`)
	const begin = Date.now()
	expect((await resolveProject(dir, {})).source).toBe('directory path')
	expect(Date.now() - begin).toBeLessThan(2000)
})

test('rejects a namespace the API would refuse', async () => {
	expect(resolveProject(tempDir(), { SUPERMEMORY_REPO_TAG: 'a/../b' })).rejects.toThrow('Invalid')
})
