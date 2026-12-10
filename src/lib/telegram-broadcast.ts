import prisma from '@/lib/prisma';
import { scheduleOrPublishSubmission } from '@/lib/content-publishing';
import type { TelegramAttachmentRecord, TelegramMessage } from '@/lib/telegram-bot';

/**
 * Telegram broadcast relay.
 *
 * An approved sender (TELEGRAM_BROADCAST_SENDER_IDS) messages the bot in a private chat.
 * The bot copies that message — text, photo or video — into every group in
 * TELEGRAM_BROADCAST_CHAT_IDS and, unless TELEGRAM_BROADCAST_FACEBOOK=false, also posts
 * it to the connected Facebook page(s) through the normal publish pipeline.
 */

function parseIdList(value?: string) {
    return (value || '')
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
}

export function getBroadcastConfig() {
    return {
        senderIds: parseIdList(process.env.TELEGRAM_BROADCAST_SENDER_IDS),
        groupIds: parseIdList(process.env.TELEGRAM_BROADCAST_CHAT_IDS),
        facebookEnabled: process.env.TELEGRAM_BROADCAST_FACEBOOK !== 'false',
        district: process.env.TELEGRAM_BROADCAST_DISTRICT || 'Hyderabad',
        state: process.env.TELEGRAM_BROADCAST_STATE || 'Telangana',
    };
}

export function isBroadcastSender(userId?: number) {
    if (!userId) return false;
    return getBroadcastConfig().senderIds.includes(String(userId));
}

export function hasBroadcastMedia(message: TelegramMessage) {
    return Boolean(
        message.photo?.length ||
            message.video ||
            (message.document && /^(image|video)\//.test(message.document.mime_type || ''))
    );
}

async function telegramApi<T>(botToken: string, method: string, payload: Record<string, unknown>): Promise<T> {
    const response = await fetch(`https://api.telegram.org/bot${botToken}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
    });

    const body = (await response.json().catch(() => ({}))) as { ok?: boolean; result?: T; description?: string };
    if (!response.ok || !body.ok) {
        throw new Error(body.description || `Telegram ${method} failed`);
    }

    return body.result as T;
}

async function getChatLabel(botToken: string, chatId: string) {
    try {
        const chat = await telegramApi<{ title?: string; username?: string }>(botToken, 'getChat', { chat_id: chatId });
        return chat.title || chat.username || chatId;
    } catch {
        return chatId;
    }
}

export interface GroupRelayResult {
    chatId: string;
    label: string;
    ok: boolean;
    error?: string;
}

/** Copy the sender's message into each configured group (no "Forwarded from" header). */
export async function relayToGroups(botToken: string, message: TelegramMessage): Promise<GroupRelayResult[]> {
    const { groupIds } = getBroadcastConfig();

    return Promise.all(
        groupIds.map(async (chatId) => {
            const label = await getChatLabel(botToken, chatId);
            try {
                await telegramApi(botToken, 'copyMessage', {
                    chat_id: chatId,
                    from_chat_id: message.chat.id,
                    message_id: message.message_id,
                });
                return { chatId, label, ok: true };
            } catch (error) {
                return { chatId, label, ok: false, error: error instanceof Error ? error.message : String(error) };
            }
        })
    );
}

export interface FacebookRelayResult {
    attempted: boolean;
    submissionId?: string;
    summary: string;
}

/** Store the message as a submission and publish it to the connected Facebook page(s). */
export async function relayToFacebook(args: {
    message: TelegramMessage;
    text: string;
    attachments: TelegramAttachmentRecord[];
}): Promise<FacebookRelayResult> {
    const config = getBroadcastConfig();
    if (!config.facebookEnabled) {
        return { attempted: false, summary: 'Facebook: off (TELEGRAM_BROADCAST_FACEBOOK=false)' };
    }

    const text = args.text.trim();
    const lines = text.split('\n').map((line) => line.trim()).filter(Boolean);
    const title = (lines[0] || 'Telegram broadcast').slice(0, 200);
    const sender = [args.message.from?.first_name, args.message.from?.last_name].filter(Boolean).join(' ');

    const submission = await prisma.contentSubmission.create({
        data: {
            source: 'telegram-broadcast',
            title,
            body: text,
            state: config.state,
            district: config.district,
            language: 'te',
            status: 'APPROVED',
            metadata: {
                captionOverride: text,
                telegram: {
                    updateSource: 'telegram-broadcast',
                    chatId: args.message.chat.id,
                    messageId: args.message.message_id,
                    fromUserId: args.message.from?.id || null,
                    fromUsername: args.message.from?.username || null,
                    fromName: sender || null,
                    attachments: args.attachments,
                },
            } as object,
        },
    });

    try {
        const result = await scheduleOrPublishSubmission(submission.id);
        const jobs = await prisma.publishJob.findMany({
            where: { submissionId: submission.id },
            select: { status: true, lastError: true, scheduledFor: true },
        });

        const published = jobs.filter((job) => job.status === 'PUBLISHED').length;
        const scheduled = jobs.filter((job) => job.status === 'SCHEDULED' || job.status === 'QUEUED');
        const failed = jobs.filter((job) => job.status === 'FAILED' || job.status === 'RETRYING' || job.status === 'READY');

        const parts = [`Facebook: ${published}/${result.jobsCreated} page(s) posted`];
        if (scheduled.length) {
            const next = scheduled
                .map((job) => job.scheduledFor)
                .filter(Boolean)
                .sort((a, b) => a!.getTime() - b!.getTime())[0];
            parts.push(`${scheduled.length} scheduled${next ? ` (next ${next.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' })} IST)` : ''}`);
        }
        if (failed.length) {
            parts.push(`${failed.length} failed: ${failed[0].lastError || 'unknown error'}`);
        }

        return { attempted: true, submissionId: submission.id, summary: parts.join(', ') };
    } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        await prisma.contentSubmission.update({
            where: { id: submission.id },
            data: { status: 'FAILED' },
        });
        return { attempted: true, submissionId: submission.id, summary: `Facebook: not posted — ${reason}` };
    }
}

export function formatBroadcastHelp(isSender: boolean) {
    const { groupIds, facebookEnabled } = getBroadcastConfig();

    if (!isSender) {
        return 'You are not on the approved sender list for broadcasts. Send /id and share the number with the admin to get access.';
    }

    return [
        'Send me any message — text, or a photo/video with a caption — and I will post it to:',
        `• ${groupIds.length} Telegram group(s)`,
        facebookEnabled ? '• the connected Facebook page(s)' : null,
        '',
        'Commands:',
        '/id — show this chat and your user ID',
        '/submit — the older structured submission format',
        '/help — this message',
    ]
        .filter((line): line is string => line !== null)
        .join('\n');
}
