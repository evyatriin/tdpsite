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
        const account = await prisma.socialAccount.findUnique({
            where: { id },
            include: {
                connectedBy: {
                    select: { id: true, name: true, role: true },
                },
            },
        });

        if (!account) {
            return NextResponse.json({ error: 'Social account not found' }, { status: 404 });
        }

        if (account.platform !== 'FACEBOOK_PAGE') {
            return NextResponse.json({ error: 'Facebook Page accounts only' }, { status: 404 });
        }

        return NextResponse.json({ account: serializeSocialAccount(account) });
    } catch (error) {
        console.error('Error fetching social account:', error);
        return NextResponse.json({ error: 'Failed to fetch social account' }, { status: 500 });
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
        const existing = await prisma.socialAccount.findUnique({
            where: { id },
        });

        if (!existing) {
            return NextResponse.json({ error: 'Social account not found' }, { status: 404 });
        }

        const body = await request.json();
        const { platform, label, externalId, pageAccessToken, pageName, notes, isActive, tokenSource } = body || {};

        const updateData: Record<string, unknown> = {};
        if (platform !== undefined && platform !== 'FACEBOOK_PAGE') {
            return NextResponse.json({ error: 'Invalid platform' }, { status: 400 });
        }
        if (platform !== undefined) updateData.platform = 'FACEBOOK_PAGE';
        if (label !== undefined) updateData.label = label;
        if (externalId !== undefined) updateData.externalId = externalId;
        if (pageAccessToken !== undefined) updateData.pageAccessToken = pageAccessToken || null;
        if (pageName !== undefined) updateData.pageName = pageName || null;
        if (notes !== undefined) updateData.notes = notes || null;
        if (typeof isActive === 'boolean') updateData.isActive = isActive;

        const hasTokenSource = Object.prototype.hasOwnProperty.call(body || {}, 'tokenSource');
        const effectiveTokenSource =
            hasTokenSource && isSocialAccountTokenSource(tokenSource) ? tokenSource : existing.tokenSource;

        if (hasTokenSource && !isSocialAccountTokenSource(tokenSource)) {
            return NextResponse.json({ error: 'Invalid tokenSource' }, { status: 400 });
        }

        const hasParentTokenField = Object.prototype.hasOwnProperty.call(body || {}, 'metaUserAccessToken');
        const normalizedParentToken = normalizeOptionalText(body?.metaUserAccessToken);
        const hasExpiryField = Object.prototype.hasOwnProperty.call(body || {}, 'metaUserTokenExpiresAt');
        const parsedExpiresAt = parseOptionalDateInput(body?.metaUserTokenExpiresAt);

        let effectiveEncryptedParentToken = existing.metaUserAccessTokenEncrypted;
        let effectiveTokenExpiresAt = existing.metaUserTokenExpiresAt;

        if (hasTokenSource && effectiveTokenSource === SocialAccountTokenSource.MANUAL && !hasParentTokenField) {
            effectiveEncryptedParentToken = null;
        }

        if (hasParentTokenField) {
            if (normalizedParentToken) {
                effectiveEncryptedParentToken = encryptMetaAccessToken(normalizedParentToken);
            } else if (effectiveTokenSource === SocialAccountTokenSource.MANUAL) {
                effectiveEncryptedParentToken = null;
            }
        }

        if (hasExpiryField) {
            if (parsedExpiresAt !== undefined) {
                effectiveTokenExpiresAt = parsedExpiresAt;
            }
        } else if (
            (hasParentTokenField && effectiveTokenSource === SocialAccountTokenSource.MANUAL) ||
            (hasTokenSource && effectiveTokenSource === SocialAccountTokenSource.MANUAL)
        ) {
            effectiveTokenExpiresAt = null;
        }

        if (hasTokenSource) {
            updateData.tokenSource = effectiveTokenSource;
        }

        if (hasParentTokenField || (hasTokenSource && effectiveTokenSource === SocialAccountTokenSource.MANUAL)) {
            updateData.metaUserAccessTokenEncrypted = effectiveEncryptedParentToken;
        }

        if (hasExpiryField || (hasTokenSource && effectiveTokenSource === SocialAccountTokenSource.MANUAL)) {
            updateData.metaUserTokenExpiresAt = effectiveTokenExpiresAt;
        }

        if (hasTokenSource || hasParentTokenField || hasExpiryField) {
            updateData.metaTokenStatus = getInitialMetaTokenStatus({
                tokenSource: effectiveTokenSource,
                parentToken: effectiveEncryptedParentToken ? '__stored__' : '',
                expiresAt: effectiveTokenExpiresAt,
            });
            updateData.metaTokenLastCheckedAt = null;
            updateData.metaTokenLastError = null;
        }

        const account = await prisma.socialAccount.update({
            where: { id: existing.id },
            data: updateData,
        });

        return NextResponse.json({ success: true, account: serializeSocialAccount(account) });
    } catch (error) {
        console.error('Error updating social account:', error);
        return NextResponse.json(
            { error: error instanceof Error ? error.message : 'Failed to update social account' },
            { status: 500 }
        );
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
        await prisma.socialAccount.delete({
            where: { id },
        });

        return NextResponse.json({ success: true });
    } catch (error) {
        console.error('Error deleting social account:', error);
        return NextResponse.json({ error: 'Failed to delete social account' }, { status: 500 });
    }
}
