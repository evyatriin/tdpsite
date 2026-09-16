import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import prisma from '@/lib/prisma';

function isAdminRole(role?: string) {
    return role === 'ADMIN' || role === 'SUPER_ADMIN';
}

async function requireAdmin() {
    const session = await auth();
    if (!session?.user || !isAdminRole(session.user.role)) {
        return null;
    }
    return session;
}

export async function GET(
    _request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const session = await requireAdmin();
        if (!session) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const { id } = await params;
        const submission = await prisma.contentSubmission.findUnique({
            where: { id },
            include: {
                assets: {
                    orderBy: { createdAt: 'asc' },
                },
                publishJobs: {
                    include: {
                        asset: true,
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
                    select: { id: true, name: true, mobile: true, role: true },
                },
            },
        });

        if (!submission) {
            return NextResponse.json({ error: 'Submission not found' }, { status: 404 });
        }

        return NextResponse.json({ submission });
    } catch (error) {
        console.error('Error fetching submission:', error);
        return NextResponse.json({ error: 'Failed to fetch submission' }, { status: 500 });
    }
}

export async function PATCH(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const session = await requireAdmin();
        if (!session) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const { id } = await params;
        const body = await request.json();
        const {
            status,
            priority,
            metadata,
            publishPausedAt,
            title,
            body: messageBody,
            state,
            district,
            constituency,
            contactName,
            contactMobile,
            referenceUrl,
            language,
        } = body || {};

        const updateData: Record<string, unknown> = {};
        const existingSubmission = await prisma.contentSubmission.findUnique({
            where: { id },
            select: { metadata: true },
        });
        const currentMetadata =
            existingSubmission?.metadata && typeof existingSubmission.metadata === 'object'
                ? (existingSubmission.metadata as Record<string, unknown>)
                : {};

        if (status) updateData.status = status;
        if (typeof priority === 'number') updateData.priority = priority;
        if (title !== undefined) updateData.title = title;
        if (messageBody !== undefined) updateData.body = messageBody;
        if (state !== undefined) updateData.state = state || null;
        if (district !== undefined) updateData.district = district;
        if (constituency !== undefined) updateData.constituency = constituency || null;
        if (contactName !== undefined) updateData.contactName = contactName || null;
        if (contactMobile !== undefined) updateData.contactMobile = contactMobile || null;
        if (referenceUrl !== undefined) updateData.referenceUrl = referenceUrl || null;
        if (language !== undefined) updateData.language = language;
        if (metadata !== undefined || publishPausedAt !== undefined) {
            updateData.metadata = {
                ...currentMetadata,
                ...(metadata && typeof metadata === 'object' ? metadata : {}),
                ...(publishPausedAt !== undefined ? { publishPausedAt } : {}),
            };
        }

        const submission = await prisma.contentSubmission.update({
            where: { id },
            data: updateData,
        });

        return NextResponse.json({ success: true, submission });
    } catch (error) {
        console.error('Error updating submission:', error);
        return NextResponse.json({ error: 'Failed to update submission' }, { status: 500 });
    }
}

export async function DELETE(
    _request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const session = await requireAdmin();
        if (!session) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const { id } = await params;
        const submission = await prisma.contentSubmission.findUnique({
            where: { id },
            select: { status: true },
        });

        if (!submission) {
            return NextResponse.json({ error: 'Submission not found' }, { status: 404 });
        }

        if (submission.status === 'PUBLISHED' || submission.status === 'PUBLISHING') {
            return NextResponse.json(
                { error: 'Published submissions cannot be deleted from the app' },
                { status: 400 }
            );
        }

        await prisma.contentSubmission.delete({
            where: { id },
        });

        return NextResponse.json({ success: true });
    } catch (error) {
        console.error('Error deleting submission:', error);
        return NextResponse.json({ error: 'Failed to delete submission' }, { status: 500 });
    }
}
