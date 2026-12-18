import { Hono } from 'hono'
import { getLang } from './i18n'
import { getKV } from './kv'
import { WebhookGenerator, EmbedGenerator, ComponentGenerator } from './discord'
import { error, misskeyApi, getUserText, getUsername, buildNoteContent } from './utils'
import type { MetaLite, Note, User } from 'misskey-js/entities.js'
import type { MisskeyWebhookPayload } from './types'

type Bindings = {
	KV: KVNamespace;
}

const app = new Hono<{ Bindings: Bindings }>()

app.get('/', r => r.redirect('https://github.com/hideki0403/misskey-webhook-to-discord/'))
app.post('/api/webhooks/:id/:token', async r => {
	const secret = r.req.header('X-Misskey-Hook-Secret')
	const kv = await getKV(r.env.KV)

	const misskeyWebhookSecret = kv.misskeyWebhookSecret
	if (misskeyWebhookSecret != null && secret !== misskeyWebhookSecret) {
		return r.json(error('Invalid secret'), 401)
	}

	const channelId = r.req.param('id')
	if (!channelId) return r.json(error('ChannelID is required'), 400)

	const token = r.req.param('token')
	if (!token) return r.json(error('Token is required'), 400)

	// Discord webhook URLs for a thread carry ?thread_id=...; forward it so
	// the message goes to the thread instead of the parent channel.
	const threadId = r.req.query('thread_id')
	if (threadId != null && !/^\d+$/.test(threadId)) {
		return r.json(error('Invalid thread_id'), 400)
	}

	const i18n = getLang(kv.lang)

	const payload = await r.req.json<MisskeyWebhookPayload>()
	const webhook = new WebhookGenerator()
	const embed = new EmbedGenerator().setTitle(i18n.unknown)
	const component = new ComponentGenerator()
	// Images go into extra embeds that share the note URL, which Discord
	// renders as a single image gallery. Keeping them out of the main embed
	// lets the title stay unlinked; the only note link is "Open in browser"
	// at the end of the description.
	const imageEmbeds: EmbedGenerator[] = []

	const applyNote = (note: Note, color: number, title: string) => {
		const { url, description, imageUrls } = buildNoteContent(payload.server, note, i18n)
		embed.setColor(color)
		embed.setTitle(title)
		embed.setDescription(description)
		embed.setMisskeyUser(note.user, payload.server)
		for (const imageUrl of imageUrls) {
			imageEmbeds.push(new EmbedGenerator().setColor(color).setUrl(url).setImage(imageUrl))
		}
	}

	switch (payload.type) {
		case 'note': {
			applyNote(payload.body.note, 0x007aff, i18n.note)
			break
		}

		case 'reply': {
			applyNote(payload.body.note, 0x007aff, i18n.reply)
			break
		}

		case 'renote': {
			applyNote(payload.body.note, 0x36d298, i18n.renote)
			break
		}

		case 'mention': {
			applyNote(payload.body.note, 0x88a6b7, i18n.mention)
			break
		}

		case 'unfollow': {
			embed.setColor(0xcb9a11)
			embed.setTitle(i18n.unfollowed)
			embed.setDescription(i18n.unfollowedDescription(getUsername(payload.server, payload.body.user)))
			embed.setMisskeyUser(payload.body.user, payload.server)
			break
		}

		case 'follow': {
			embed.setColor(0x36aed2)
			embed.setTitle(i18n.follow)
			embed.setDescription(i18n.followDescription(getUsername(payload.server, payload.body.user)))
			embed.setMisskeyUser(payload.body.user, payload.server)
			break
		}

		case 'followed': {
			embed.setColor(0x36aed2)
			embed.setTitle(i18n.followed)
			embed.setDescription(i18n.followedDescription(getUsername(payload.server, payload.body.user)))
			embed.setMisskeyUser(payload.body.user, payload.server)
			break
		}

		case 'reaction': {
			embed.setColor(0x36d298)
			embed.setTitle(i18n.reaction)
			embed.setDescription(i18n.reactionDescription)
			break
		}

		case 'abuseReport':
		case 'abuseReportResolved': {
			const reporter = await misskeyApi<User>(payload.server, 'users/show', { userId: payload.body.reporterId })
			const reportedUser = await misskeyApi<User>(payload.server, 'users/show', { userId: payload.body.targetUserId })
			const assignee = payload.body.assigneeId ? await misskeyApi<User>(payload.server, 'users/show', { userId: payload.body.assigneeId }) : null

			if (payload.type === 'abuseReport') {
				embed.setColor(0xdd2e44)
				embed.setTitle(i18n.createdAbuseReport)
				embed.setDescription(`${i18n.createdAbuseReportDescription(getUsername(payload.server, reporter))}\n[${i18n.viewAbuseReport}](${payload.server}/admin/abuses)`)
				// component.addLinkButton(i18n.viewAbuseReport, `${payload.server}/admin/abuses`)
				// https://discord.com/developers/docs/resources/webhook#execute-webhook
				// > Requires an application-owned webhook.
			} else {
				embed.setColor(0x36d298)
				embed.setTitle(i18n.resolvedAbuseReport)
				embed.setDescription(i18n.resolvedAbuseReportDescription(assignee ? getUsername(payload.server, assignee) : '???'))
			}

			embed.addField(i18n.comment, payload.body.comment, false)
			embed.addField(i18n.reporter, getUserText(payload.server, reporter), true)
			embed.addField(i18n.reportedUser, getUserText(payload.server, reportedUser), true)

			if (assignee) embed.addField(i18n.assignee, getUserText(payload.server, assignee), true)
			if (reportedUser.avatarUrl) embed.setThumbnail(reportedUser.avatarUrl)

			break
		}

		case 'userCreated': {
			embed.setColor(0xcb9a11)
			embed.setTitle(i18n.userCreated)
			embed.setDescription(i18n.userCreatedDescription(getUsername(payload.server, payload.body)))
			break
		}
	}

	const instance = await misskeyApi<MetaLite>(payload.server, 'meta')

	embed.setTimestamp(new Date(payload.createdAt))
	embed.setFooter({
		text: `${instance.shortName ?? instance.name ?? 'Misskey'} (${instance.uri.replace(/^https?:\/\//, '')})`,
		icon_url: instance.iconUrl ?? undefined
	})

	webhook.addEmbed(embed)
	for (const imageEmbed of imageEmbeds) webhook.addEmbed(imageEmbed)
	webhook.addComponent(component)

	if (kv.overrideWebhookUser) {
		if ('userId' in payload) {
			const user = await misskeyApi<User>(payload.server, 'users/show', { userId: payload.userId })
			webhook.setUsername(user.name ?? user.username)
			if (user.avatarUrl) webhook.setAvatarUrl(user.avatarUrl)
		} else {
			webhook.setUsername(instance.shortName ?? instance.name ?? 'Misskey')
			if (instance.iconUrl) webhook.setAvatarUrl(instance.iconUrl)
		}
	}

	try {
		await webhook.send(channelId, token, threadId)
	} catch (e) {
		console.error(e)
		return r.json(error('Failed to send webhook. Please check the channel ID and secret.'), 500)
	}

	return r.json({
		status: 'ok',
	})
})

app.post('/api/purge-cache/:key', async r => {
	const secret = r.req.header('X-Secret')
	const webhookSecret = (await getKV(r.env.KV)).misskeyWebhookSecret
	if (webhookSecret != null && secret !== webhookSecret) {
		return r.json(error('Invalid secret'), 401)
	}

	const cache = caches.default
	const result = await cache.delete(decodeURIComponent(atob(r.req.param('key'))))

	return r.json({
		status: 'ok',
		purged: result
	})
})

export default app
