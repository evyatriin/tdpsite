import { NextRequest, NextResponse } from 'next/server';
import { SocialAccountTokenSource } from '@prisma/client';
import { auth } from '@/lib/auth';
import { getInitialMetaTokenStatus } from '@/lib/meta-token-health';
import prisma from '@/lib/prisma';
import {
    isSocialAccountTokenSource,
    normalizeOptionalText,
    parseOptionalDateInput,
    serializeSocialAccount,
} from '@/lib/social-account-admin';
import { encryptMetaAccessToken } from '@/lib/token-crypto';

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

export async function GET() {
    try {
        const session = await requireAdmin();
        if (!session) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const accounts = await prisma.socialAccount.findMany({
            where: { platform: 'FACEBOOK_PAGE' },
            orderBy: [{ label: 'asc' }],
            include: {
                connectedBy: {
                    select: { id: true, name: true, role: true },
                },
            },
        });

        return NextResponse.json({ items: accounts.map(serializeSocialAccount) });
    } catch (error) {
        console.error('Error fetching social accounts:', error);
        return NextResponse.json({ error: 'Failed to fetch social accounts' }, { status: 500 });
    }
}

export async function POST(request: NextRequest) {
    try {
        const session = await requireAdmin();
        if (!session) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const body = await request.json();
        const {
            platform,
            label,
            externalId,
            pageAccessToken,
            pageName,
            notes,
            isActive = true,
            tokenSource = SocialAccountTokenSource.MANUAL,
            metaUserAccessToken,
            metaUserTokenExpiresAt,
        } = body || {};

        if (!platform || !label || !externalId) {
            return NextResponse.json(
                { error: 'platform, label, and externalId are required' },
                { status: 400 }
            );
        }

        if (platform !== 'FACEBOOK_PAGE') {
            return NextResponse.json({ error: 'Invalid platform' }, { status: 400 });
        }

        if (!isSocialAccountTokenSource(tokenSource)) {
            return NextResponse.json({ error: 'Invalid tokenSource' }, { status: 400 });
        }

        const normalizedParentToken = normalizeOptionalText(metaUserAccessToken);
        const normalizedExpiresAt = parseOptionalDateInput(metaUserTokenExpiresAt);
        const encryptedParentToken = normalizedParentToken
            ? encryptMetaAccessToken(normalizedParentToken)
            : null;
        const initialTokenStatus = getInitialMetaTokenStatus({
            tokenSource,
            parentToken: normalizedParentToken,
            expiresAt: normalizedExpiresAt === undefined ? null : normalizedExpiresAt,
        });

        const account = await prisma.socialAccount.create({
            data: {
                platform,
                label,
                externalId,
                pageAccessToken: pageAccessToken || null,
                pageName: pageName || null,
                notes: notes || null,
                isActive: Boolean(isActive),
                tokenSource,
                metaUserAccessTokenEncrypted: encryptedParentToken,
                metaUserTokenExpiresAt: normalizedExpiresAt === undefined ? null : normalizedExpiresAt,
                metaTokenStatus: initialTokenStatus,
                metaTokenLastError: null,
                metaTokenLastCheckedAt: null,
                metaPageTokenLastSyncedAt: null,
                connectedById: session.user.id,
            },
        });

        return NextResponse.json({ success: true, account: serializeSocialAccount(account) }, { status: 201 });
    } catch (error) {
        console.error('Error creating social account:', error);
        return NextResponse.json(
            { error: error instanceof Error ? error.message : 'Failed to create social account' },
            { status: 500 }
        );
    }
}
