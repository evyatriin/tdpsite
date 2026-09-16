import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import prisma from '@/lib/prisma';
import { queueSubmissionPublishing } from '@/lib/content-publishing';
import { notifyTelegramAdminChats } from '@/lib/telegram-bot';
import { uploadFile } from '@/lib/storage';

function isAdminRole(role?: string) {
    return role === 'ADMIN' || role === 'SUPER_ADMIN';
}

function hasBotToken(request: NextRequest) {
    const expected = process.env.BOT_SUBMISSION_TOKEN;
    if (!expected) return false;

    const provided = request.headers.get('x-bot-token');
    return provided === expected;
}

async function isAdminSession() {
    const session = await auth();
    return Boolean(session?.user && isAdminRole(session.user.role));
}

function getAutoQueueTime() {
    if (process.env.AUTO_QUEUE_BOT_SUBMISSIONS !== 'true') return null;

    const delayMinutes = Number(process.env.AUTO_QUEUE_DELAY_MINUTES || '0');
    if (!Number.isFinite(delayMinutes) || delayMinutes <= 0) {
        return new Date();
    }

    return new Date(Date.now() + delayMinutes * 60 * 1000);
}

function parseMaybeJson(value: FormDataEntryValue | null) {
    if (typeof value !== 'string' || !value.trim()) return undefined;

    try {
        const parsed = JSON.parse(value);
        return parsed && typeof parsed === 'object' ? parsed : undefined;
    } catch {
        return undefined;
    }
}

function toStringOrNull(value: FormDataEntryValue | null | undefined) {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    return trimmed || null;
}

async function readSubmissionPayload(request: NextRequest) {
    const contentType = request.headers.get('content-type') || '';

    if (contentType.includes('multipart/form-data')) {
        const formData = await request.formData();
        const mediaFile = formData.get('media');
        const mediaKindRaw = toStringOrNull(formData.get('mediaKind')) || 'text';
        const mediaKind = mediaKindRaw === 'video' ? 'video' : mediaKindRaw === 'image' ? 'image' : 'text';
        const metadata = (parseMaybeJson(formData.get('metadata')) as Record<string, unknown> | undefined) || {};
        const tags = parseMaybeJson(formData.get('tags'));

        if (mediaFile instanceof File && mediaFile.size > 0) {
            const buffer = Buffer.from(await mediaFile.arrayBuffer());
            const uploadResult = await uploadFile(buffer, mediaFile.name || `submission-${Date.now()}`, 'submissions');
            const mimeType = mediaFile.type || (mediaKind === 'video' ? 'video/mp4' : 'image/jpeg');
            const attachmentKind = mediaKind === 'video' || mimeType.startsWith('video/') ? 'video' : 'photo';
            const attachments = [
                {
                    kind: attachmentKind,
                    fileName: mediaFile.name || `submission-${Date.now()}`,
                    mimeType,
                    storageUrl: uploadResult.url,
                    storageKey: uploadResult.key,
                    fileSize: mediaFile.size,
                },
            ];

            metadata.telegram = {
                ...(typeof metadata.telegram === 'object' && metadata.telegram !== null ? metadata.telegram : {}),
                attachments,
            };
        }

        return {
            source: toStringOrNull(formData.get('source')) || 'bot',
            title: toStringOrNull(formData.get('title')),
            body: toStringOrNull(formData.get('body')),
            state: toStringOrNull(formData.get('state')),
            district: toStringOrNull(formData.get('district')),
            constituency: toStringOrNull(formData.get('constituency')),
            contactName: toStringOrNull(formData.get('contactName')),
            contactMobile: toStringOrNull(formData.get('contactMobile')),
            referenceUrl: toStringOrNull(formData.get('referenceUrl')),
            language: toStringOrNull(formData.get('language')) || 'te',
            metadata,
            tags: Array.isArray(tags) ? tags : [],
            priority: Number(toStringOrNull(formData.get('priority')) || '0'),
        };
    }

    const body = await request.json();
    return {
        source: body?.source || 'bot',
        title: body?.title,
        body: body?.body,
        state: body?.state,
        district: body?.district,
        constituency: body?.constituency,
        contactName: body?.contactName,
        contactMobile: body?.contactMobile,
        referenceUrl: body?.referenceUrl,
        language: body?.language || 'te',
        metadata: body?.metadata || {},
        tags: body?.tags || [],
        priority: body?.priority ?? 0,
    };
}

// GET /api/submissions - List intake submissions for admins
export async function GET(request: NextRequest) {
    try {
        if (!(await isAdminSession())) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const { searchParams } = new URL(request.url);
        const status = searchParams.get('status');
        const district = searchParams.get('district');
        const limit = parseInt(searchParams.get('limit') || '25', 10);
        const page = parseInt(searchParams.get('page') || '1', 10);
        const skip = (page - 1) * limit;

        const where: Record<string, unknown> = {};
        if (status) where.status = status;
        if (district) where.district = district;

        const [items, total] = await Promise.all([
            prisma.contentSubmission.findMany({
                where,
                include: {
                    assets: {
                        orderBy: { createdAt: 'asc' },
                    },
                publishJobs: {
                    include: {
                        socialAccount: {
                            select: {
                                id: true,
                                label: true,
                                pageName: true,
                                platform: true,
                            },
                        },
                    },
                    orderBy: { createdAt: 'asc' },
                },
                createdBy: {
                    select: { id: true, name: true, role: true },
                },
                },
                orderBy: { createdAt: 'desc' },
                skip,
                take: limit,
            }),
            prisma.contentSubmission.count({ where }),
        ]);

        return NextResponse.json({
            items,
            total,
            page,
            pageSize: limit,
            totalPages: Math.ceil(total / limit),
        });
    } catch (error) {
        console.error('Error listing submissions:', error);
        return NextResponse.json({ error: 'Failed to fetch submissions' }, { status: 500 });
    }
}

// POST /api/submissions - Bot intake endpoint
export async function POST(request: NextRequest) {
    try {
        const session = await auth();
        const isAdmin = Boolean(session?.user && isAdminRole(session.user.role));
        const isBot = hasBotToken(request);

        if (!isAdmin && !isBot) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const body = await readSubmissionPayload(request);
        const {
            source = 'bot',
            title,
            body: messageBody,
            state,
            district,
            constituency,
            contactName,
            contactMobile,
            referenceUrl,
            language = 'te',
            metadata = {},
            tags = [],
            priority = 0,
        } = body || {};
        const normalizedPriority = Number(priority);

        if (!title || !messageBody || !district) {
            return NextResponse.json(
                { error: 'title, body, and district are required' },
                { status: 400 }
            );
        }

        const submission = await prisma.contentSubmission.create({
            data: {
                source,
                title,
                body: messageBody,
                state: state || null,
                district,
                constituency: constituency || null,
                contactName: contactName || null,
                contactMobile: contactMobile || null,
                referenceUrl: referenceUrl || null,
                language,
                metadata,
                tags,
                priority: Number.isFinite(normalizedPriority) ? normalizedPriority : 0,
                status: 'RECEIVED',
                createdById: session?.user?.id || null,
            },
        });

        const automation: Record<string, unknown> = {};
        const autoQueueTime = getAutoQueueTime();

        await notifyTelegramAdminChats(
            `New submission received\nTitle: ${submission.title}\nDistrict: ${submission.district}\nStatus: ${submission.status}`
        );

        if (autoQueueTime) {
            try {
                const queued = await queueSubmissionPublishing(submission.id, {
                    scheduledFor: autoQueueTime,
                });
                automation.autoQueued = queued;
            } catch (error) {
                automation.autoQueueError = error instanceof Error ? error.message : 'Auto-queue failed';
                await notifyTelegramAdminChats(
                    `Auto-queue failed\nTitle: ${submission.title}\nDistrict: ${submission.district}\nReason: ${automation.autoQueueError}`
                );
            }
        }

        return NextResponse.json({ success: true, submission, automation }, { status: 201 });
    } catch (error) {
        console.error('Error creating submission:', error);
        return NextResponse.json({ error: 'Failed to create submission' }, { status: 500 });
    }
}
