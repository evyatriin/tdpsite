import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { buildMetaAuthorizationUrl, createMetaState, getConfiguredAppOrigin } from '@/lib/meta-oauth';

function isAdminRole(role?: string) {
    return role === 'ADMIN' || role === 'SUPER_ADMIN';
}

export async function GET(request: NextRequest) {
    try {
        const session = await auth();
        if (!session?.user || !isAdminRole(session.user.role)) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const { searchParams, origin: requestOrigin } = new URL(request.url);
        const appOrigin = getConfiguredAppOrigin(requestOrigin);
        const returnTo = searchParams.get('returnTo') || '/admin/social-accounts';
        const state = createMetaState(session, returnTo);
        const authorizationUrl = buildMetaAuthorizationUrl({ origin: appOrigin, state });

        return NextResponse.redirect(authorizationUrl);
    } catch (error) {
        const message = error instanceof Error ? error.message : 'Failed to start Meta connection';
        const fallbackOrigin = getConfiguredAppOrigin(new URL(request.url).origin);
        return NextResponse.redirect(
            new URL(`/admin/social-accounts?metaError=${encodeURIComponent(message)}`, fallbackOrigin)
        );
    }
}
