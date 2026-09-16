import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { connectMetaAccounts, getConfiguredAppOrigin, verifyMetaState } from '@/lib/meta-oauth';

function isAdminRole(role?: string) {
    return role === 'ADMIN' || role === 'SUPER_ADMIN';
}

export async function GET(request: NextRequest) {
    const { searchParams, origin: requestOrigin } = new URL(request.url);
    const appOrigin = getConfiguredAppOrigin(requestOrigin);
    const fallbackUrl = new URL('/admin/social-accounts', appOrigin);

    try {
        const session = await auth();
        if (!session?.user || !isAdminRole(session.user.role)) {
            return NextResponse.redirect(new URL('/login', appOrigin));
        }

        const error = searchParams.get('error_message') || searchParams.get('error_description');
        if (error) {
            throw new Error(error);
        }

        const code = searchParams.get('code');
        const state = searchParams.get('state');
        if (!code || !state) {
            throw new Error('Meta did not return an authorization code');
        }

        const payload = verifyMetaState(state, session);
        const result = await connectMetaAccounts({ code, origin: appOrigin, session });
        const redirectUrl = new URL(payload.returnTo || '/admin/social-accounts', appOrigin);

        if (result.facebookPages > 0) {
            redirectUrl.searchParams.set('metaConnected', `${result.facebookPages} Facebook Page(s)`);
        } else {
            redirectUrl.searchParams.set(
                'metaError',
                'Meta login succeeded, but /me/accounts returned no Facebook Pages. Make sure the user manages at least one page and grants page access during Meta consent.'
            );
        }

        return NextResponse.redirect(redirectUrl);
    } catch (error) {
        fallbackUrl.searchParams.set(
            'metaError',
            error instanceof Error ? error.message : 'Failed to connect Meta accounts'
        );
        return NextResponse.redirect(fallbackUrl);
    }
}
