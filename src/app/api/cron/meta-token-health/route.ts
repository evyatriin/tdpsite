import { NextRequest, NextResponse } from 'next/server';
import { refreshMetaTokenHealth } from '@/lib/meta-token-health';

function getProvidedCronSecret(request: NextRequest) {
    const headerSecret = request.headers.get('x-cron-secret');
    if (headerSecret) return headerSecret;

    return new URL(request.url).searchParams.get('secret');
}

function isAuthorizedCron(request: NextRequest) {
    const secret = process.env.META_TOKEN_CRON_SECRET || process.env.PUBLISH_CRON_SECRET;
    if (!secret) return false;

    return getProvidedCronSecret(request) === secret;
}

async function handleCronRun(request: NextRequest) {
    try {
        if (!isAuthorizedCron(request)) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const { searchParams } = new URL(request.url);
        const limit = parseInt(searchParams.get('limit') || '100', 10);
        const includeInactive = searchParams.get('includeInactive') === 'true';

        const result = await refreshMetaTokenHealth({
            limit,
            includeInactive,
        });

        return NextResponse.json(result);
    } catch (error) {
        console.error('Error running Meta token health cron:', error);
        return NextResponse.json(
            { error: error instanceof Error ? error.message : 'Failed to run Meta token health checks' },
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
