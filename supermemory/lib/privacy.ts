/**
 * Everything here runs on text of any length before it is sent, so each pattern either consumes
 * what it scans or has bounded repetition. test/privacy.test.ts times the worst cases.
 */
const MASK = '[REDACTED]'

const KEYWORD = String.raw`(?:api[-_]?key|access[-_]?key|private[-_]?key|secret|token|password|passwd|credential|[-_]pass|[-_]pwd|psk|\bx-key|密码|密钥|口令)`
const KEY = String.raw`${KEYWORD}(?:[-_]?(?:access|key|id|base|value)){0,3}`

const PEM = /-----BEGIN ([A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?)-----[\s\S]*?(?:-----END \1-----|$)/g
const URL_LOGIN =
	/([a-z][a-z0-9+.-]{0,30}:\/\/)([^\s/:@"'`<>]{0,200}:(?!\d{1,5}(?:[\/?#\s]|$))[^\s"'`<>]{1,500}|[^\s/:@"'`<>]{1,500})@/gi
/** Share links carry the whole credential, in many encodings. */
const PROXY_LINK = /\b((?:vmess|vless|trojan|ss|ssr|hysteria2?|hy2|tuic):\/\/)[^\s"'`<>]{8,}/gi
const CONTROLLER = /((?:http-api|external-controller-access)[ \t]{0,8}=[ \t]{0,8})[^\s@]{4,200}@/gi
const WEBHOOK = /(https:\/\/hooks\.slack\.com\/)[^\s"'`<>]+/gi
const SIGNATURE = /([?&][\w-]{0,40}sig(?:nature)?=)[^&\s"'`<>]{16,}/gi
const NETRC = /(\blogin[ \t]{1,8}\S{1,100}\s{1,8}password[ \t]{1,8})\S{4,}/gi
const AUTHORIZATION = /(authorization\\?["']?[ \t]{0,8}[:=][ \t]{0,8}\\?["']?(?:[A-Za-z0-9-]{1,30}[ \t]{1,8})?)([^\s"',;\\]{8,})/gi
const COOKIE = /(cookie["']?[ \t]{0,8}:[ \t]{0,8}["']?)([^\s"'=;]{1,200}=[^\n"']{4,})/gi
const BEARER = /\b(Bearer|Basic)([ \t]{1,8})([A-Za-z0-9._~+/=-]{16,})/gi
const YAML_BLOCK = new RegExp(String.raw`(${KEY}["']?[ \t]{0,8}:[ \t]{0,8}[|>][-+]?[ \t]{0,8}\n)((?:[ \t][^\n]*(?:\n|$))+)`, 'gi')
const NAME_VALUE = new RegExp(
	String.raw`(name["']?\s{0,8}:\s{0,8}["']?[\w.-]{0,80}${KEYWORD}[\w.-]{0,40}["']?,?\s{1,80}["']?value["']?\s{0,8}:\s{0,8}["']?)([^\s"',]{4,})`,
	'gi',
)
const ASSIGNMENT = new RegExp(
	String.raw`(${KEY}(?:\\?["'])?)([ \t]{0,20}(?:=>|:=|[:=：])(?!=)(?:\*\*)?[ \t]{0,20}(?:\n[ \t]{1,20})?)(?:(")((?:[^"\\\n]|\\[^\n])*)|(')((?:[^'\\\n]|\\[^\n])*)|(\\")([^"\\\n]*)|(${'`'})([^${'`'}\n]*)|([^\s"'${'`'}<>]+))`,
	'gi',
)
const FLAG = new RegExp(String.raw`(--[a-z-]{0,30}${KEYWORD}[ \t]{1,8}["']?)([^\s"'${'`'}-][^\s"'${'`'}]{5,})`, 'gi')
const CURL_USER = /((?<=\s)(?:-u|--user)[ \t]{0,4}["']?[^\s:"'@]{1,100}:)([^\s"'`]{4,})/g
const MYSQL = /(\bmysql(?:dump|admin)?\b[^\n]{0,300}?[ \t]-p)([^\s]{4,})/g
const TOKENS =
	/(?<![A-Za-z0-9_])(?:(?:sk|rk|pk)[-_][A-Za-z0-9_-]{16,}|(?:sm|sgamp|hf|npm|whsec|gh[pousr]|github_pat|dop_v1)_[A-Za-z0-9_-]{16,}|(?:glpat|pypi|pplx|xai|tskey|xapp|xox[a-z]|GOCSPX)-[A-Za-z0-9_-]{10,}|SG\.[A-Za-z0-9_.-]{20,}|(?:AKIA|ASIA)[A-Z0-9]{16}|AIza[A-Za-z0-9_-]{30,}|ya29\.[A-Za-z0-9_-]{20,}|AGE-SECRET-KEY-1[A-Z0-9]{40,}|\d{8,10}:[A-Za-z0-9_-]{35})/g
const JWT = /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g

function isPlaceholder(value: string): boolean {
	return (
		/^(?:\[(?:REDACTED|PRIVATE)\].*|<[^>]*>?|\{\{.*|\*+|\.+|x+)$/i.test(value) ||
		/^\$(?:\{[^}]*\}?|\(.*|[A-Z_][A-Z0-9_]*)$/.test(value) ||
		(/^(?:your|example|placeholder|changeme|dummy)(?:[-_ ].*)?$/i.test(value) && !/\d/.test(value))
	)
}

/** `token = getToken(req)` and `token: response.nextToken` are code, not credentials. */
const isCode = (value: string) => /^[\w$.]+\(.*\)[;,]?$/.test(value) || /^[A-Za-z_$]+(?:\.[A-Za-z_$]+)+[;,]?$/.test(value)

/** Masks common credential formats. This is best effort: it cannot recognise every secret. */
export function redactSecrets(text: string): string {
	return text
		.replace(PEM, MASK)
		.replace(PROXY_LINK, `$1${MASK}`)
		.replace(CONTROLLER, `$1${MASK}@`)
		.replace(WEBHOOK, `$1${MASK}`)
		.replace(SIGNATURE, `$1${MASK}`)
		.replace(NETRC, `$1${MASK}`)
		.replace(URL_LOGIN, (match, scheme: string, login: string) =>
			(!login.includes(':') && login.length < 16) || isPlaceholder(login.slice(login.indexOf(':') + 1)) ? match : `${scheme}${MASK}@`,
		)
		.replace(AUTHORIZATION, (match, prefix: string, value: string) => (isPlaceholder(value) ? match : prefix + MASK))
		.replace(COOKIE, `$1${MASK}`)
		.replace(BEARER, (match, scheme: string, gap: string, value: string) => (/[\dA-Z=]/.test(value) ? scheme + gap + MASK : match))
		.replace(YAML_BLOCK, `$1  ${MASK}\n`)
		.replace(NAME_VALUE, (match, prefix: string, value: string) => (isPlaceholder(value) ? match : prefix + MASK))
		.replace(ASSIGNMENT, (match, key: string, separator: string, q1, v1, q2, v2, q3, v3, q4, v4, bare: string | undefined) => {
			const quote: string = q1 ?? q2 ?? q3 ?? q4 ?? ''
			const value: string = v1 ?? v2 ?? v3 ?? v4 ?? bare ?? ''
			const isPassword = /pass|pwd|psk|密码|口令/i.test(key)
			// Short values are usually words or types. A short password with a digit is still masked.
			const tooShort = value.length < 8 && !(isPassword && value.length >= 4 && /\d/.test(value))
			if (tooShort || isPlaceholder(value)) return match
			// A nested YAML key, not a value.
			if (!quote && separator.includes('\n') && value.endsWith(':')) return match
			if (!isPassword && /^\d{1,9}[;,]?$/.test(value)) return match
			if (!quote && !isPassword && /\s/.test(separator) && isCode(value)) return match
			// Keep the rest of a URL query.
			const rest = quote || isPassword ? '' : (value.match(/&[\w.-]+=.*$/)?.[0] ?? '')
			return key + separator + quote + MASK + rest
		})
		.replace(FLAG, (match, prefix: string, value: string) => (isPlaceholder(value) ? match : prefix + MASK))
		.replace(CURL_USER, (match, prefix: string, value: string) => (/^\d+$/.test(value) || isPlaceholder(value) ? match : prefix + MASK))
		.replace(MYSQL, `$1${MASK}`)
		.replace(TOKENS, (match) => (/^[a-z]{2,8}[-_][a-z_-]+$/.test(match) ? match : MASK)) // keeps sk-learn-…, sm_project_…
		.replace(JWT, MASK)
}

/**
 * Removes memory this plugin injected, so recalled facts are not saved again as new ones, the
 * reply suggestions Amp appends to an answer, and the note the RTK plugin adds to a prompt.
 */
export function stripInjected(text: string): string {
	for (const tag of ['supermemory-recall', 'supermemory-context', 'suggested-replies', 'rtk']) {
		let result = ''
		let position = 0
		for (;;) {
			const start = text.indexOf(`<${tag}>`, position)
			const end = start < 0 ? -1 : text.indexOf(`</${tag}>`, start)
			if (end < 0) break
			result += text.slice(position, start)
			position = end + tag.length + 3
		}
		text = result + text.slice(position)
	}
	return text
}

/** Replaces <private> blocks, which may nest. An unclosed block hides everything after it. */
export function stripPrivate(text: string): { text: string; found: boolean } {
	let result = ''
	let position = 0
	let depth = 0
	for (const tag of text.matchAll(/`<\/?private(?:\s[^<>]{0,200})?>`|<(\/?)private(?:\s[^<>]{0,200})?>/gi)) {
		// A tag quoted as `<private>` is talked about, not used.
		if (tag[0].startsWith('`')) continue
		if (!tag[1]) {
			if (depth++ === 0) result += `${text.slice(position, tag.index)}[PRIVATE]`
		} else if (depth > 0 && --depth === 0) {
			position = tag.index + tag[0].length
		}
	}
	return { text: depth > 0 ? result : result + text.slice(position), found: result !== '' }
}

/** What may leave the machine: no injected memory, no <private> blocks, no known secrets. */
export function clean(text: string): string {
	return redactSecrets(stripPrivate(stripInjected(text)).text).trim()
}
