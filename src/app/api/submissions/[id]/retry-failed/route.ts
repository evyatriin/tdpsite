import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import prisma from '@/lib/prisma';
import { retryFailedSubmissionJobs } from '@/lib/content-publishing';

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

        const result = await retryFailedSubmissionJobs(id, {
            scheduledFor,
            targetAccountIds,
        });

        return NextResponse.json({
            success: true,
            submissionId: id,
            result,
        });
    } catch (error) {
        console.error('Error retrying failed submission jobs:', error);
        return NextResponse.json(
            { error: error instanceof Error ? error.message : 'Failed to retry failed jobs' },
            { status: 500 }
        );
    }
}
