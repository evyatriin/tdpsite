import { basename } from 'node:path';
import { uploadFile } from '@/lib/storage';
import prisma from '@/lib/prisma';
import type { BotSubmissionInput } from '@/types';
import { postBotSubmission } from './bot-client';
import {
    formatBroadcastHelp,
    getBroadcastConfig,
    hasBroadcastMedia,
    isBroadcastSender,
    relayToFacebook,
    relayToGroups,
} from './telegram-broadcast';

export interface TelegramChat {
    id: number;
    type: string;
    title?: string;
    username?: string;
    first_name?: string;
    last_name?: string;
}

export interface TelegramUser {
    id: number;
    is_bot?: boolean;
    first_name?: string;
    last_name?: string;
    username?: string;
    language_code?: string;
}

export interface TelegramPhotoSize {
    file_id: string;
    file_unique_id: string;
    width: number;
    height: number;
    file_size?: number;
}

export interface TelegramVideo {
    file_id: string;
    file_unique_id: string;
    width: number;
    height: number;
    duration: number;
    file_name?: string;
    mime_type?: string;
    file_size?: number;
}

export interface TelegramDocument {
    file_id: string;
    file_unique_id: string;
    file_name?: string;
    mime_type?: string;
    file_size?: number;
}

export interface TelegramMessage {
    message_id: number;
    date?: number;
    chat: TelegramChat;
    from?: TelegramUser;
    text?: string;
    caption?: string;
    photo?: TelegramPhotoSize[];
    video?: TelegramVideo;
    document?: TelegramDocument;
}

export interface TelegramUpdate {
    update_id: number;
    message?: TelegramMessage;
    edited_message?: TelegramMessage;
    channel_post?: TelegramMessage;
    edited_channel_post?: TelegramMessage;
}

export interface TelegramAttachmentRecord {
    kind: 'photo' | 'video' | 'document';
    fileId: string;
    fileName: string;
    mimeType: string;
    fileSize?: number;
    width?: number;
    height?: number;
    durationSeconds?: number;
    telegramFilePath: string;
    storageUrl: string;
    storageKey: string;
}

export interface TelegramSubmissionResult {
    success: boolean;
    message: string;
    submissionId?: string;
    submissionTitle?: string;
}

interface TelegramParsedSubmission extends BotSubmissionInput {
    command?: 'submit' | 'help' | 'start';
    attachments?: TelegramAttachmentRecord[];
    rawText?: string;
}

interface TelegramChatDefault {
    state?: string;
    district?: string;
    constituency?: string;
}

function normalizeText(input: string) {
    return input.replace(/\r\n/g, '\n').trim();
}

function stripLeadingCommand(text: string) {
    const lines = normalizeText(text).split('\n');
    if (!lines.length) return { command: null as string | null, text: '' };

    const firstLine = lines[0].trim();
    if (!firstLine.startsWith('/')) {
        return { command: null as string | null, text: lines.join('\n').trim() };
    }

    const command = firstLine.split(/\s+/, 1)[0].slice(1).split('@')[0].toLowerCase();
    const commandText = firstLine.replace(/^\/\S+(?:@\S+)?\s*/, '');
    const remainingText = lines.slice(1).join('\n');

    return {
        command,
        text: [commandText, remainingText].filter(Boolean).join('\n').trim(),
    };
}

function parseListValue(value: string) {
    return value
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
}

function parseIdList(value?: string) {
    return (value || '')
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
}

function isTelegramChatAllowed(chatId: number) {
    const allowedChatIds = parseIdList(process.env.TELEGRAM_ALLOWED_CHAT_IDS);
    return allowedChatIds.length === 0 || allowedChatIds.includes(String(chatId));
}

function getTelegramChatDefaults(chatId: number): TelegramChatDefault {
    const rawDefaults = process.env.TELEGRAM_CHAT_DEFAULTS;
    if (!rawDefaults) return {};

    try {
        const defaults = JSON.parse(rawDefaults) as Record<string, TelegramChatDefault>;
        return defaults[String(chatId)] || {};
    } catch (error) {
        console.error('Invalid TELEGRAM_CHAT_DEFAULTS JSON:', error);
        return {};
    }
}

function normalizeFieldKey(key: string) {
    return key.toLowerCase().replace(/\s+/g, '');
}

function getSuggestedFileName(kind: TelegramAttachmentRecord['kind'], message: TelegramMessage, mimeType: string) {
    const extensionFromMime = mimeType === 'video/quicktime' ? 'mov' : mimeType.split('/').pop()?.split(';')[0];
    const extension = extensionFromMime || (kind === 'video' ? 'mp4' : 'jpg');
    return `telegram-${message.message_id}-${kind}.${extension}`;
}

function buildStructuredSubmission(message: TelegramMessage, rawText: string): TelegramParsedSubmission {
    const text = stripLeadingCommand(rawText).text;
    const lines = text ? text.split('\n') : [];
    const metadata: Record<string, unknown> = {};
    const bodyLines: string[] = [];
    const parsed: Record<string, string> = {};

    for (const line of lines) {
        const match = line.match(/^\s*([A-Za-z][A-Za-z\s_-]{1,40})\s*:\s*(.+)\s*$/);
        if (match) {
            const key = normalizeFieldKey(match[1]);
            parsed[key] = match[2].trim();
            continue;
        }

        if (line.trim()) {
            bodyLines.push(line.trim());
        }
    }

    const chatLabel = message.chat.title || message.chat.username || message.from?.first_name || 'Telegram';
    const defaults = getTelegramChatDefaults(message.chat.id);
    const title = parsed.title || bodyLines.shift() || `Telegram update from ${chatLabel}`;
    const body = parsed.body || bodyLines.join('\n').trim();
    const district = parsed.district || defaults.district || '';

    metadata.telegram = {
        updateSource: 'telegram',
        chatId: message.chat.id,
        chatType: message.chat.type,
        chatTitle: message.chat.title || null,
        chatUsername: message.chat.username || null,
        messageId: message.message_id,
        fromUserId: message.from?.id || null,
        fromUsername: message.from?.username || null,
        fromName: [message.from?.first_name, message.from?.last_name].filter(Boolean).join(' ') || null,
        rawText,
    };

    if (parsed.state || defaults.state) metadata.state = parsed.state || defaults.state;
    if (parsed.constituency || defaults.constituency) metadata.constituency = parsed.constituency || defaults.constituency;
    if (parsed.contactname) metadata.contactName = parsed.contactname;
    if (parsed.contactmobile || parsed.mobile || parsed.phone) metadata.contactMobile = parsed.contactmobile || parsed.mobile || parsed.phone;
    if (parsed.referenceurl || parsed.url) metadata.referenceUrl = parsed.referenceurl || parsed.url;
    if (parsed.language) metadata.language = parsed.language;
    if (parsed.tags) metadata.tags = parseListValue(parsed.tags);
    if (parsed.priority) metadata.priority = Number(parsed.priority);

    return {
        source: 'telegram',
        title,
        body,
        district,
        state: parsed.state || defaults.state || 'Telangana',
        constituency: parsed.constituency || defaults.constituency || undefined,
        contactName: parsed.contactname || undefined,
        contactMobile: parsed.contactmobile || parsed.mobile || parsed.phone || undefined,
        referenceUrl: parsed.referenceurl || parsed.url || undefined,
        language: parsed.language || 'te',
        metadata,
        tags: parsed.tags ? parseListValue(parsed.tags) : [],
        priority: parsed.priority ? Number(parsed.priority) : 0,
    };
}

async function getTelegramFile(botToken: string, fileId: string) {
    const response = await fetch(`https://api.telegram.org/bot${botToken}/getFile`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ file_id: fileId }),
    });

    const payload = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        result?: { file_path?: string };
        description?: string;
    };

    if (!response.ok || !payload.ok || !payload.result?.file_path) {
        throw new Error(payload.description || 'Failed to resolve Telegram file');
    }

    return payload.result.file_path;
}

async function downloadTelegramFile(botToken: string, filePath: string) {
    const response = await fetch(`https://api.telegram.org/file/bot${botToken}/${filePath}`);
    if (!response.ok) {
        throw new Error('Failed to download Telegram file');
    }

    const buffer = Buffer.from(await response.arrayBuffer());
    return buffer;
}

async function storeTelegramAttachment(
    botToken: string,
    attachment:
        | { kind: 'photo'; fileId: string; fileName: string; mimeType: string; fileSize?: number; width?: number; height?: number }
        | {
              kind: 'video' | 'document';
              fileId: string;
              fileName: string;
              mimeType: string;
              fileSize?: number;
              width?: number;
              height?: number;
              durationSeconds?: number;
          }
): Promise<TelegramAttachmentRecord> {
    const filePath = await getTelegramFile(botToken, attachment.fileId);
    const buffer = await downloadTelegramFile(botToken, filePath);
    const uploadName = attachment.fileName || basename(filePath) || getSuggestedFileName(attachment.kind, { message_id: 0, chat: { id: 0, type: 'private' } }, attachment.mimeType);
    const uploadResult = await uploadFile(buffer, uploadName, 'telegram');

    return {
        kind: attachment.kind,
        fileId: attachment.fileId,
        fileName: uploadName,
        mimeType: attachment.mimeType,
        fileSize: attachment.fileSize,
        width: attachment.width,
        height: attachment.height,
        durationSeconds: 'durationSeconds' in attachment ? attachment.durationSeconds : undefined,
        telegramFilePath: filePath,
        storageUrl: uploadResult.url,
        storageKey: uploadResult.key,
    };
}

function extractAttachmentDescriptors(message: TelegramMessage) {
    const attachments: Array<
        | { kind: 'photo'; fileId: string; fileName: string; mimeType: string; fileSize?: number; width?: number; height?: number }
        | {
              kind: 'video' | 'document';
              fileId: string;
              fileName: string;
              mimeType: string;
              fileSize?: number;
              width?: number;
              height?: number;
              durationSeconds?: number;
          }
    > = [];

    const photo = message.photo?.[message.photo.length - 1];
    if (photo) {
        attachments.push({
            kind: 'photo',
            fileId: photo.file_id,
            fileName: `telegram-photo-${message.message_id}.jpg`,
            mimeType: 'image/jpeg',
            fileSize: photo.file_size,
            width: photo.width,
            height: photo.height,
        });
    }

    if (message.video) {
        attachments.push({
            kind: 'video',
            fileId: message.video.file_id,
            fileName: message.video.file_name || `telegram-video-${message.message_id}.mp4`,
            mimeType: message.video.mime_type || 'video/mp4',
            fileSize: message.video.file_size,
            width: message.video.width,
            height: message.video.height,
            durationSeconds: message.video.duration,
        });
    }

    if (message.document && /^(image|video)\//.test(message.document.mime_type || '')) {
        attachments.push({
            kind: 'document',
            fileId: message.document.file_id,
            fileName: message.document.file_name || `telegram-document-${message.message_id}`,
            mimeType: message.document.mime_type || 'application/octet-stream',
            fileSize: message.document.file_size,
        });
    }

    return attachments;
}

async function buildSubmissionFromMessage(message: TelegramMessage, botToken: string): Promise<TelegramParsedSubmission> {
    const rawText = normalizeText(message.text || message.caption || '');
    const structured = buildStructuredSubmission(message, rawText);
    const attachmentDescriptors = extractAttachmentDescriptors(message);

    const attachments: TelegramAttachmentRecord[] = [];
    for (const attachment of attachmentDescriptors) {
        attachments.push(await storeTelegramAttachment(botToken, attachment));
    }

    if (attachments.length > 0) {
        structured.metadata = {
            ...(structured.metadata || {}),
            telegram: {
                ...((structured.metadata as Record<string, unknown> | undefined)?.telegram as Record<string, unknown>),
                attachments,
            },
        };
    }

    return {
        ...structured,
        attachments,
        rawText,
    };
}

export function formatTelegramSubmissionHelp() {
    return [
        'Send a post with /submit, then use this format:',
        '',
        '/submit',
        'District: Hyderabad',
        'Title: Local event headline',
        'Body: Full message body',
        'State: Telangana',
        'Constituency: Example',
        'Contact Name: Example Name',
        'Contact Mobile: 9999999999',
        'Reference URL: https://example.com',
        'Tags: tag1, tag2',
        '',
        'You can also attach one photo or video to the same /submit message.',
        'Use /status to check your latest post.',
        'Use /help anytime to see this again.',
    ].join('\n');
}

export async function sendTelegramMessage(botToken: string, chatId: number, text: string): Promise<void> {
    const response = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            chat_id: chatId,
            text,
            disable_web_page_preview: true,
        }),
    });

    if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload?.description || 'Failed to send Telegram message');
    }
}

async function sendLatestSubmissionStatus(botToken: string, message: TelegramMessage, submissionId?: string) {
    const submissions = await prisma.contentSubmission.findMany({
        where: {
            source: 'telegram',
            ...(submissionId ? { id: submissionId } : {}),
        },
        include: {
            publishJobs: {
                orderBy: { createdAt: 'desc' },
                take: 4,
            },
        },
        orderBy: { createdAt: 'desc' },
        take: submissionId ? 1 : 20,
    });

    const match = submissions.find((submission) => {
        if (submissionId) return true;
        const metadata = submission.metadata as { telegram?: { chatId?: number; fromUserId?: number } } | null;
        return metadata?.telegram?.chatId === message.chat.id || metadata?.telegram?.fromUserId === message.from?.id;
    });

    if (!match) {
        await sendTelegramMessage(botToken, message.chat.id, 'No recent Telegram submission found for this chat.');
        return;
    }

    const jobSummary = match.publishJobs.length
        ? `\nPublish jobs: ${match.publishJobs.map((job) => `${job.platform} ${job.status}`).join(', ')}`
        : '';

    await sendTelegramMessage(
        botToken,
        message.chat.id,
        `Submission: ${match.title}\nID: ${match.id}\nDistrict: ${match.district}\nStatus: ${match.status}${jobSummary}`
    );
}

export async function notifyTelegramAdminChats(text: string) {
    const botToken = process.env.TELEGRAM_BOT_TOKEN;
    const adminChatIds = parseIdList(process.env.TELEGRAM_ADMIN_CHAT_IDS);
    if (!botToken || adminChatIds.length === 0) return;

    await Promise.allSettled(
        adminChatIds.map((chatId) => sendTelegramMessage(botToken, Number(chatId), text))
    );
}

async function handleBroadcast(
    message: TelegramMessage,
    botToken: string,
    parsedText: string
): Promise<TelegramSubmissionResult> {
    const chatId = message.chat.id;
    const { groupIds } = getBroadcastConfig();

    if (isLoneCommand(parsedText) && !hasBroadcastMedia(message)) {
        await sendTelegramMessage(botToken, chatId, formatBroadcastHelp(true));
        return { success: false, message: 'Unknown command from broadcast sender' };
    }

    if (!parsedText && !hasBroadcastMedia(message)) {
        await sendTelegramMessage(botToken, chatId, 'I can relay text, photos and videos. Please send one of those.');
        return { success: false, message: 'Unsupported message type for broadcast' };
    }

    const groupResults = await relayToGroups(botToken, message);

    // Download any photo/video so it can be uploaded to Facebook as well.
    let facebookSummary = '';
    let submissionId: string | undefined;
    try {
        const attachments: TelegramAttachmentRecord[] = [];
        if (getBroadcastConfig().facebookEnabled) {
            for (const descriptor of extractAttachmentDescriptors(message)) {
                attachments.push(await storeTelegramAttachment(botToken, descriptor));
            }
        }
        const facebook = await relayToFacebook({ message, text: parsedText, attachments });
        facebookSummary = facebook.summary;
        submissionId = facebook.submissionId;
    } catch (error) {
        facebookSummary = `Facebook: not posted — ${error instanceof Error ? error.message : String(error)}`;
    }

    const okGroups = groupResults.filter((result) => result.ok);
    const failedGroups = groupResults.filter((result) => !result.ok);
    const lines = [
        groupIds.length
            ? `Telegram: posted to ${okGroups.length}/${groupIds.length} group(s)${okGroups.length ? ` — ${okGroups.map((r) => r.label).join(', ')}` : ''}`
            : 'Telegram: no groups configured (TELEGRAM_BROADCAST_CHAT_IDS is empty)',
        ...failedGroups.map((result) => `  ✗ ${result.label}: ${result.error}`),
        facebookSummary,
    ].filter(Boolean);

    await sendTelegramMessage(botToken, chatId, lines.join('\n'));

    return {
        success: okGroups.length > 0 || facebookSummary.includes('posted'),
        message: lines.join(' | '),
        submissionId,
    };
}

function isLoneCommand(text: string) {
    // A lone slash-command such as "/foo" (no other content) is treated as a command, not a post.
    return /^\/\S+$/.test(text.trim());
}

export async function handleTelegramUpdate(
    update: TelegramUpdate,
    options: {
        appBaseUrl?: string;
        botToken?: string;
    }
): Promise<TelegramSubmissionResult> {
    const message = update.message || update.edited_message || update.channel_post || update.edited_channel_post;
    if (!message) {
        return {
            success: false,
            message: 'No Telegram message found in update',
        };
    }

    const botToken = options.botToken || process.env.TELEGRAM_BOT_TOKEN;
    if (!botToken) {
        throw new Error('TELEGRAM_BOT_TOKEN is not configured');
    }

    const parsedText = normalizeText(message.text || message.caption || '');
    const commandLine = parsedText.split('\n', 1)[0].trim();
    const command = commandLine.startsWith('/') ? commandLine.split(/\s+/, 1)[0].slice(1).split('@')[0].toLowerCase() : null;
    const chatId = message.chat.id;

    // /id works everywhere (including groups) so admins can collect chat and user IDs for setup.
    if (command === 'id') {
        const lines = [
            `Chat ID: ${chatId}`,
            `Chat type: ${message.chat.type}${message.chat.title ? ` (${message.chat.title})` : ''}`,
        ];
        if (message.from?.id) lines.push(`Your user ID: ${message.from.id}`);
        await sendTelegramMessage(botToken, chatId, lines.join('\n'));
        return { success: true, message: 'Chat/user IDs sent' };
    }

    const broadcastConfig = getBroadcastConfig();
    const broadcastEnabled = broadcastConfig.senderIds.length > 0;
    const isPrivateChat = message.chat.type === 'private';
    const isSender = isPrivateChat && isBroadcastSender(message.from?.id);
    const isLegacyCommand = command === 'submit' || command === 'status';

    // Broadcast target groups: stay silent on ordinary chatter (an admin bot receives every group message).
    if (!isPrivateChat && !command && broadcastConfig.groupIds.includes(String(chatId))) {
        return { success: true, message: 'Ignored message in broadcast target group' };
    }

    if (isPrivateChat && broadcastEnabled && !isLegacyCommand) {
        if (command === 'help' || command === 'start' || !isSender) {
            await sendTelegramMessage(botToken, chatId, formatBroadcastHelp(isSender));
            return { success: isSender, message: isSender ? 'Broadcast help sent' : 'Sender is not approved for broadcasts' };
        }

        if (!update.message) {
            await sendTelegramMessage(botToken, chatId, 'Edits are not re-posted. Send a new message to broadcast the corrected version.');
            return { success: false, message: 'Ignored edited broadcast message' };
        }

        return handleBroadcast(message, botToken, parsedText);
    }

    if (!isTelegramChatAllowed(chatId)) {
        await sendTelegramMessage(botToken, chatId, 'This Telegram chat is not approved for submissions yet.');
        return {
            success: false,
            message: 'Telegram chat is not allowlisted',
        };
    }

    if (command === 'help' || command === 'start') {
        await sendTelegramMessage(botToken, chatId, formatTelegramSubmissionHelp());
        return {
            success: true,
            message: 'Help sent to Telegram chat',
        };
    }

    if (command === 'status') {
        const submissionId = commandLine.replace(/^\/\S+(?:@\S+)?\s*/, '').trim() || undefined;
        await sendLatestSubmissionStatus(botToken, message, submissionId);
        return {
            success: true,
            message: 'Status sent to Telegram chat',
        };
    }

    const submission = await buildSubmissionFromMessage(message, botToken);
    const cleanedText = stripLeadingCommand(submission.rawText || parsedText).text;
    const isSubmitCommand = command === 'submit';

    if (isSubmitCommand && !cleanedText && !submission.attachments?.length) {
        await sendTelegramMessage(
            botToken,
            chatId,
            `I need the submission details after /submit.\n\n${formatTelegramSubmissionHelp()}`
        );

        return {
            success: false,
            message: 'Submission command missing body',
        };
    }

    if (!submission.district) {
        await sendTelegramMessage(
            botToken,
            chatId,
            `I need a district before I can submit this.\n\n${formatTelegramSubmissionHelp()}`
        );

        return {
            success: false,
            message: 'District missing in Telegram submission',
        };
    }

    if (!submission.body) {
        await sendTelegramMessage(
            botToken,
            chatId,
            `I need the body of the post as well.\n\n${formatTelegramSubmissionHelp()}`
        );

        return {
            success: false,
            message: 'Body missing in Telegram submission',
        };
    }

    const response = await postBotSubmission(submission, {
        baseUrl: options.appBaseUrl || process.env.BOT_API_BASE_URL || process.env.NEXT_PUBLIC_APP_URL,
        token: process.env.BOT_SUBMISSION_TOKEN,
    });

    const attachmentSummary = submission.attachments?.length
        ? `\nAttachments: ${submission.attachments.length} file${submission.attachments.length === 1 ? '' : 's'} uploaded`
        : '';

    await sendTelegramMessage(
        botToken,
        chatId,
        `Submission received: ${response.submission?.title || submission.title}\nDistrict: ${response.submission?.district || submission.district}\nStatus: ${response.submission?.status || 'RECEIVED'}${attachmentSummary}`
    );

    return {
        success: true,
        message: 'Telegram submission forwarded to /api/submissions',
        submissionId: response.submission?.id,
        submissionTitle: response.submission?.title || submission.title,
    };
}
