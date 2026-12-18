import { env, fetchMock, SELF } from 'cloudflare:test'
import { describe, it, expect, beforeAll, afterEach } from 'vitest'

function notePayload() {
	return JSON.stringify({
		server: 'https://misskey.example.com',
		hookId: 'hook1',
		userId: 'user1',
		eventId: 'event1',
		createdAt: 1700000000000,
		type: 'note',
		body: {
			note: {
				id: 'note1',
				text: 'hello',
				user: { id: 'user1', username: 'alice', name: 'Alice', host: null, avatarUrl: null },
				files: [
					{ id: 'f1', name: 'a.png', type: 'image/png', url: 'https://files.example.com/a.png', isSensitive: false },
					{ id: 'f2', name: 'b.png', type: 'image/png', url: 'https://files.example.com/b.png', isSensitive: false },
				],
			},
		},
	})
}

async function postWebhook(path: string) {
	return SELF.fetch(`https://worker.example.com${path}`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: notePayload(),
	})
}

describe('POST /api/webhooks/:id/:token', () => {
	beforeAll(async () => {
		fetchMock.activate()
		fetchMock.disableNetConnect()

		await env.KV.put('lang', 'ja_jp')
		await env.KV.delete('internal-kv-cache')

		fetchMock.get('https://misskey.example.com')
			.intercept({ path: '/api/meta', method: 'POST' })
			.reply(200, JSON.stringify({
				name: 'Example',
				shortName: null,
				uri: 'https://misskey.example.com',
				iconUrl: null,
			}), { headers: { 'content-type': 'application/json' } })
			.persist()
	})

	afterEach(() => {
		fetchMock.assertNoPendingInterceptors()
	})

	it('forwards a note with images as embeds with a link to the note', async () => {
		let discordBody: any
		fetchMock.get('https://discord.com')
			.intercept({ path: '/api/webhooks/123/token', method: 'POST' })
			.reply((opts) => {
				discordBody = JSON.parse(opts.body as string)
				return { statusCode: 204, data: '' }
			})

		const response = await postWebhook('/api/webhooks/123/token')

		expect(response.status).toBe(200)
		expect(discordBody.embeds).toHaveLength(3)
		// The title is not a link; the only note link is "ブラウザで開く".
		expect(discordBody.embeds[0].title).toBe('ノートを投稿しました')
		expect(discordBody.embeds[0].url).toBeUndefined()
		expect(discordBody.embeds[0].image).toBeUndefined()
		expect(discordBody.embeds[0].description).toContain('[ブラウザで開く](https://misskey.example.com/notes/note1)')
		expect(discordBody.embeds[0].author.url).toBe('https://misskey.example.com/@alice')
		// Images share the note URL so Discord groups them into a gallery.
		expect(discordBody.embeds[1].url).toBe('https://misskey.example.com/notes/note1')
		expect(discordBody.embeds[1].image).toEqual({ url: 'https://files.example.com/a.png' })
		expect(discordBody.embeds[2].url).toBe('https://misskey.example.com/notes/note1')
		expect(discordBody.embeds[2].image).toEqual({ url: 'https://files.example.com/b.png' })
	})

	it('forwards thread_id so the message goes to the thread', async () => {
		fetchMock.get('https://discord.com')
			.intercept({ path: '/api/webhooks/123/token?thread_id=456', method: 'POST' })
			.reply(204, '')

		const response = await postWebhook('/api/webhooks/123/token?thread_id=456')

		expect(response.status).toBe(200)
	})

	it('rejects a non-numeric thread_id', async () => {
		const response = await postWebhook('/api/webhooks/123/token?thread_id=abc')

		expect(response.status).toBe(400)
	})
})
