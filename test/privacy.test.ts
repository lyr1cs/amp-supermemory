import { expect, test } from 'bun:test'
import { clean, redactSecrets } from '../supermemory/lib/privacy'

// Assembled at run time so that secret scanners do not flag this file.
const j = (...parts: string[]) => parts.join('')
const secrets = [
	j('sk-', 'ant-api03-abcdefghijklmnop'),
	j('sm_', 'abcdefghijklmnop12345678'),
	j('gh', 'p_abcdefghijklmnopqrstuvwxyz0123456789'),
	j('AKIA', 'ABCDEFGHIJKLMNOP'),
	j('xo', 'xb-1234567890-abcdefghij'),
	j('eyJ', 'hbGciOiJI.eyJzdWIiOiIx.c2lnbmF0dXJl'),
	j('pplx-', 'abcdefghijklmnop12345678'),
]
test('masks credentials in common positions', () => {
	for (const secret of secrets) for (const text of [secret, `key: "${secret}"`, `(${secret})`, `Authorization: Bearer ${secret}`]) expect(redactSecrets(text)).not.toContain(secret)
	expect(redactSecrets('MY_API_KEY="hunter2hunter2"')).toBe('MY_API_KEY="[REDACTED]"')
	expect(redactSecrets('postgres://bob:hunter2pass@db/x')).toBe('postgres://[REDACTED]@db/x')
	expect(redactSecrets('-----BEGIN RSA PRIVATE KEY-----\nabc')).toBe('[REDACTED]')
})
test('leaves ordinary text alone', () => {
	for (const text of ['The token budget is 4000', 'password: ${DB_PASSWORD}', 'see https://github.com/a/b?x=1', 'git@github.com:a/b.git', 'risk-assessment-of-the-plan', 'task-management-is-important'])
		expect(redactSecrets(text)).toBe(text)
})
test('an unclosed private block hides the rest', () => expect(clean('a <private>b c')).toBe('a [PRIVATE]'))

test('private tags may carry attributes and nest; quoted tags are ordinary text', () => {
	for (const text of ['<private reason="x">S</private>', '<private >S</private >', '<private>a <private>b</private> S</private>'])
		expect(clean(`before ${text} after`)).toBe('before [PRIVATE] after')
	expect(clean('the `<private>` tag hides text')).toBe('the `<private>` tag hides text')
})

test('masks credentials by context', () => {
	const S = 'Zk39xQvT81mWpL'
	for (const text of [
		`{"accessToken": "${S}"}`, `authToken: '${S}'`, `clientSecret: "${S}"`, `"SecretAccessKey": "${S}"`, `PASSWORD=your${S}`,
		`mysqldump -u root -p${S} db`, `tool --password ${S}`, `tool --api-key "${S}"`, `curl -u admin:${S} https://x`,
		`Authorization: token ${S}`, `Cookie: session=${S}`, `https://${S}abc@github.com/a/b`, `postgres://u:ab/${S}@h/db`,
		`PGPASSWORD=${S}`, `DB_PASS=${S}`, `MYSQL_PWD=${S}`, `SECRET_KEY_BASE=${S}`, `{\\"password\\":\\"${S}\\"}`,
		`"password": "ab\\"${S}"`, `password: |\n  ${S}\nnext: 1`, `- name: DB_PASSWORD\n  value: ${S}`, `{"token": "${S}`,
		`${'sk'}_live_${S}${S}`, `${'hf'}_${S}${S}`, `https://hooks.slack.com/services/T0/B0/${S}`, `url?private_token=${S}`,
		`-----BEGIN PGP PRIVATE KEY BLOCK-----\n${S}\n-----END PGP PRIVATE KEY BLOCK-----`,
	]) expect(redactSecrets(text), text).not.toContain(S)
})

test('leaves code and prose alone', () => {
	for (const text of [
		'a basic characterization of it', 'const token = getTokenFromRequest(req)', 'nextToken: response.nextToken',
		'sk-learn-pipelines-for-everyone', 'http://localhost:4873/@scope/pkg', 'ssh://git@github.com/a/b', 'maxTokens: 4000000',
		'docker run -u 1000:1000 image', 'const key = process.env.API_KEY',
	]) expect(redactSecrets(text)).toBe(text)
})

test('stays fast on 200 KB of hostile input', () => {
	const uuid = '123e4567-e89b-12d3-a456-426614174000-'
	for (const unit of ['a-', 'secret-', 'a.', 'eyJaaaaaaaa-', 'eyJaaaaaaaa.', uuid, '<supermemory-recall>', '<private>', '<private ', '</private>', 'a://', 'a://b:', '--token ', '--a', 'name:', 'name: token ', 'password: |\n ', '-----BEGIN PRIVATE KEY-----', 'token=', 'token="\\', 'mysql ', 'cookie:a', 'authorization: ', ' -u a', 'Bearer ', 'a', ' ', '\n']) {
		const begin = performance.now()
		clean(unit.repeat(Math.ceil(200_000 / unit.length)))
		expect(performance.now() - begin, JSON.stringify(unit)).toBeLessThan(1000)
	}
})

test('private blocks may hold code', () => {
	expect(clean('<private>`diagnosis X`</private> draft it')).toBe('[PRIVATE] draft it')
	expect(clean('<private>use `x`</private> visible')).toBe('[PRIVATE] visible')
	expect(clean('<private>```\ncode\n```</private> visible')).toBe('[PRIVATE] visible')
})

test('masks weak and chat-style passwords', () => {
	for (const [text, secret] of [
		['password=12345678', '12345678'], ['postgres://admin:12345678@h/db', '12345678'], ['password: Correct.Horse.Battery', 'Horse'],
		['password: MyPass(2024)', 'MyPass'], ['api_key:\n  Zk39xQvT81mW', 'Zk39'], ['password: `Zk39xQvT81mW`', 'Zk39'],
		['**Password:** Zk39xQvT81mW', 'Zk39'], ['password：Zk39xQvT81mW', 'Zk39'], ['密码：Zk39xQvT81mW', 'Zk39'], ['postgres://u:ab@Zk39@h', 'Zk39'],
		['machine h login bob password Zk39xQvT', 'Zk39'], ['https://b/x?X-Amz-Signature=0123456789abcdef0123', '0123456789abcdef'],
		[`${'123456789'}:${'AAbbCCddEEffGGhhIIjjKKllMMnnOOppQQr'}`, 'AAbb'],
	] as const) expect(redactSecrets(text), text).not.toContain(secret)
})

test('keeps ordinary names and the rest of a query', () => {
	for (const text of ['hf_hub_download_files_here', 'npm_config_registry_url', 'pypi-publishing-workflow', 'if token==expected_value:', 'What is the token:\nsomething ordinary'])
		expect(redactSecrets(text)).toBe(text)
	expect(redactSecrets('x?token=abcdefgh12&page=2')).toBe('x?token=[REDACTED]&page=2')
})

test('masks short passwords with a digit, proxy links and controller passwords', () => {
	const S = 'Zk39xQvT81mWpL'
	for (const [text, secret] of [
		['password: hunter2', 'hunter2'], ['密码：abc123', 'abc123'], ['password=abc12', 'abc12'],
		[`= snell, 1.2.3.4, 443, psk=${S}, version=6`, S], [`trojan://${S}@h:443`, S], ['trojan://short1pw@h:443', 'short1pw'],
		[`vmess://${'eyJpZCI6IlprMzl4UXZUODFtV3BMIn0'}`, 'eyJpZCI6'], [`ss://${'YWVzLTI1Ni1nY206cGFzcw'}@h:8388#n`, 'YWVz'],
		[`http-api = ${S}@127.0.0.1:6171`, S], [`X-Key: ${S}`, S], [`ya29.${S}${S}`, S],
	] as const) expect(redactSecrets(text), text).not.toContain(secret)
})

test('keeps ports, nested keys and short words', () => {
	for (const text of [
		'https://api.example.com:443?user=a@b.com', 'wss://relay.example.com/socket', 'token:\n  expiresIn: 3600',
		'password:\n    description: the login field', 'password: string', 'const password = await prompt()', 'index_key = some_value_here',
	]) expect(redactSecrets(text)).toBe(text)
})
