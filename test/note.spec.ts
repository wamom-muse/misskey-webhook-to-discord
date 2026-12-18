import { describe, it, expect } from 'vitest'
import { buildNoteContent, getNoteUrl, MAX_EMBED_IMAGES } from '../src/utils'
import { getLang } from '../src/i18n'
import type { DriveFile, Note } from 'misskey-js/entities.js'

const server = 'https://misskey.example.com'
const i18n = getLang('ja_jp')

function file(overrides: Partial<DriveFile> = {}): DriveFile {
	return {
		id: 'file1',
		name: 'photo.png',
		type: 'image/png',
		url: 'https://files.example.com/photo.png',
		isSensitive: false,
		...overrides,
	} as DriveFile
}

function note(overrides: Partial<Note> = {}): Note {
	return {
		id: 'note1',
		text: 'hello',
		user: { id: 'user1', username: 'alice', name: 'Alice', host: null },
		files: [],
		...overrides,
	} as Note
}

describe('getNoteUrl', () => {
	it('builds the note URL from the server origin', () => {
		expect(getNoteUrl(server, note())).toBe(`${server}/notes/note1`)
		expect(getNoteUrl(`${server}/`, note())).toBe(`${server}/notes/note1`)
	})

	it('prefers the origin URL of remote notes', () => {
		expect(getNoteUrl(server, note({ url: 'https://remote.example.com/notes/abc' })))
			.toBe('https://remote.example.com/notes/abc')
	})
})

describe('buildNoteContent', () => {
	it('embeds attached images and adds an open-in-browser link', () => {
		const content = buildNoteContent(server, note({ files: [file()] }), i18n)
		expect(content.imageUrls).toEqual(['https://files.example.com/photo.png'])
		expect(content.url).toBe(`${server}/notes/note1`)
		expect(content.description).toContain('hello')
		expect(content.description).toContain(`[ブラウザで開く](${server}/notes/note1)`)
	})

	it('embeds at most 4 images and links the rest', () => {
		const files = Array.from({ length: 6 }, (_, i) => file({
			id: `file${i}`,
			name: `photo${i}.png`,
			url: `https://files.example.com/photo${i}.png`,
		}))
		const content = buildNoteContent(server, note({ files }), i18n)
		expect(content.imageUrls).toHaveLength(MAX_EMBED_IMAGES)
		expect(content.description).toContain('[添付ファイル: photo4.png](https://files.example.com/photo4.png)')
		expect(content.description).toContain('[添付ファイル: photo5.png](https://files.example.com/photo5.png)')
	})

	it('links sensitive and non-image files instead of embedding them', () => {
		const content = buildNoteContent(server, note({
			files: [
				file({ id: 's', name: 'secret.png', url: 'https://files.example.com/secret.png', isSensitive: true }),
				file({ id: 'v', name: 'movie.mp4', type: 'video/mp4', url: 'https://files.example.com/movie.mp4' }),
			],
		}), i18n)
		expect(content.imageUrls).toEqual([])
		expect(content.description).toContain('[センシティブな添付ファイル: secret.png](https://files.example.com/secret.png)')
		expect(content.description).toContain('[添付ファイル: movie.mp4](https://files.example.com/movie.mp4)')
	})

	it('shows the original note for a pure renote', () => {
		const original = note({
			id: 'original1',
			text: 'original text',
			user: { id: 'user2', username: 'bob', name: 'Bob', host: null } as Note['user'],
			files: [file()],
		})
		const content = buildNoteContent(server, note({ id: 'renote1', text: null, renote: original }), i18n)
		expect(content.url).toBe(`${server}/notes/original1`)
		expect(content.imageUrls).toEqual(['https://files.example.com/photo.png'])
		expect(content.description).toContain('original text')
		expect(content.description).toContain(`Renote元: [Bob](${server}/@bob)`)
	})

	it('keeps the description within the Discord limit and keeps the link', () => {
		const content = buildNoteContent(server, note({ text: 'a'.repeat(10000), files: [file()] }), i18n)
		expect(content.description.length).toBeLessThanOrEqual(4096)
		expect(content.description).toContain(`[ブラウザで開く](${server}/notes/note1)`)
	})

	it('works for image-only notes without text', () => {
		const content = buildNoteContent(server, note({ text: null, files: [file()] }), i18n)
		expect(content.imageUrls).toHaveLength(1)
		expect(content.description).toBe(`[ブラウザで開く](${server}/notes/note1)`)
	})
})
