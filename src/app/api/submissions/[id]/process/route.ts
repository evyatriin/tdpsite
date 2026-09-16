import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import prisma from '@/lib/prisma';
import { createAndPublishSubmission } from '@/lib/content-publishing';

function isAdminRole(role?: string) {
    return role === 'ADMIN' || role === 'SUPER_ADMIN';
}

export async function POST(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const session = await auth();
        if (!session?.user || !isAdminRole(session.user.role)) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const { id } = await params;
        const body = await request.json().catch(() => ({}));
        const scheduledFor = body?.scheduledFor ?? null;
        const targetAccountIds = Array.isArray(body?.targetAccountIds)
            ? body.targetAccountIds.filter((value: unknown): value is string => typeof value === 'string')
            : undefined;

        const submission = await prisma.contentSubmission.findUnique({
            where: { id },
        });

        if (!submission) {
            return NextResponse.json({ error: 'Submission not found' }, { status: 404 });
        }

        if (submission.status === 'REJECTED') {
            return NextResponse.json(
                { error: 'Rejected submissions cannot be processed' },
                { status: 400 }
            );
        }

        const result = await createAndPublishSubmission(id, {
            scheduledFor,
            targetAccountIds,
        });

        return NextResponse.json({
            success: true,
            submissionId: id,
            result,
        }, {
            status: result && 'published' in result && result.published ? 200 : 202,
        });
    } catch (error) {
        console.error('Error processing submission:', error);
        return NextResponse.json(
            { error: error instanceof Error ? error.message : 'Failed to process submission' },
            { status: 500 }
        );
    }
}
