import { NextRequest, NextResponse } from 'next/server';
import { runDuePublishJobs } from '@/lib/content-publishing';

function getProvidedCronSecret(request: NextRequest) {
    const headerSecret = request.headers.get('x-cron-secret');
    if (headerSecret) return headerSecret;

    return new URL(request.url).searchParams.get('secret');
}

function isAuthorizedCron(request: NextRequest) {
    const secret = process.env.PUBLISH_CRON_SECRET;
    if (!secret) return false;

    return getProvidedCronSecret(request) === secret;
}

async function handleCronRun(request: NextRequest) {
    try {
        if (!isAuthorizedCron(request)) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const { searchParams } = new URL(request.url);
        const submissionId = searchParams.get('submissionId') || undefined;
        const limit = parseInt(searchParams.get('limit') || '25', 10);

        const result = await runDuePublishJobs({
            submissionId,
            limit,
            now: new Date(),
        });

        return NextResponse.json({
            success: true,
            ...result,
        });
    } catch (error) {
        console.error('Error running publish jobs cron:', error);
        return NextResponse.json(
            { error: error instanceof Error ? error.message : 'Failed to run publish jobs' },
            { status: 500 }
        );
    }
}

export async function GET(request: NextRequest) {
    return handleCronRun(request);
}

export async function POST(request: NextRequest) {
    return handleCronRun(request);
}
