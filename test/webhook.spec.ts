import { env, fetchMock, SELF } from 'cloudflare:test'
import { describe, it, expect, beforeAll, afterEach } from 'vitest'

describe('POST /api/webhooks/:id/:token', () => {
	beforeAll(() => {
		fetchMock.activate()
		fetchMock.disableNetConnect()
	})

	afterEach(() => {
		fetchMock.assertNoPendingInterceptors()
	})

	it('forwards a note with images as embeds with a link to the note', async () => {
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

		let discordBody: any
		fetchMock.get('https://discord.com')
			.intercept({ path: '/api/webhooks/123/token', method: 'POST' })
			.reply((opts) => {
				discordBody = JSON.parse(opts.body as string)
				return { statusCode: 204, data: '' }
			})

		const response = await SELF.fetch('https://worker.example.com/api/webhooks/123/token', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({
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
			}),
		})

		expect(response.status).toBe(200)
		expect(discordBody.embeds).toHaveLength(2)
		expect(discordBody.embeds[0].url).toBe('https://misskey.example.com/notes/note1')
		expect(discordBody.embeds[0].image).toEqual({ url: 'https://files.example.com/a.png' })
		expect(discordBody.embeds[0].description).toContain('[ブラウザで開く](https://misskey.example.com/notes/note1)')
		expect(discordBody.embeds[0].author.url).toBe('https://misskey.example.com/@alice')
		// Extra images share the note URL so Discord groups them into a gallery.
		expect(discordBody.embeds[1].url).toBe('https://misskey.example.com/notes/note1')
		expect(discordBody.embeds[1].image).toEqual({ url: 'https://files.example.com/b.png' })
	})
})
