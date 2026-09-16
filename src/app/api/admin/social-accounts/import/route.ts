import { NextRequest, NextResponse } from 'next/server';
import { SocialAccountTokenSource } from '@prisma/client';
import { auth } from '@/lib/auth';
import { getInitialMetaTokenStatus } from '@/lib/meta-token-health';
import prisma from '@/lib/prisma';
import {
    isSocialAccountTokenSource,
    normalizeOptionalText,
    parseOptionalDateInput,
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

function toText(value: unknown) {
    return typeof value === 'string' ? value.trim() : '';
}

function collectImportItems(value: unknown): Array<Record<string, unknown>> {
    if (Array.isArray(value)) {
        return value.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object');
    }

    if (!value || typeof value !== 'object') return [];

    const record = value as Record<string, unknown>;
    for (const key of ['data', 'accounts', 'items', 'pages']) {
        const candidate = record[key];
        if (Array.isArray(candidate)) {
            return candidate.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object');
        }
    }

    return [];
}

function parseBodyPayload(body: unknown) {
    if (typeof body === 'string') {
        const trimmed = body.trim();
        if (!trimmed) return [];
        return collectImportItems(JSON.parse(trimmed));
    }

    if (!body || typeof body !== 'object') return [];

    const record = body as Record<string, unknown>;
    if (typeof record.accountsJson === 'string' && record.accountsJson.trim()) {
        return collectImportItems(JSON.parse(record.accountsJson));
    }

    if (typeof record.payload === 'string' && record.payload.trim()) {
        return collectImportItems(JSON.parse(record.payload));
    }

    if (Array.isArray(record.payload)) {
        return collectImportItems(record.payload);
    }

    return collectImportItems(body);
}

function parseImportTokenSource(body: unknown) {
    if (!body || typeof body !== 'object') return SocialAccountTokenSource.MANUAL;

    const record = body as Record<string, unknown>;
    const candidate = record.tokenSource ?? record.token_source;

    return isSocialAccountTokenSource(candidate) ? candidate : SocialAccountTokenSource.MANUAL;
}

function parseImportParentToken(body: unknown) {
    if (!body || typeof body !== 'object') return null;

    const record = body as Record<string, unknown>;
    return normalizeOptionalText(
        record.metaUserAccessToken ??
            record.meta_user_access_token ??
            record.userAccessToken ??
            record.user_access_token
    );
}

function parseImportParentTokenExpiry(body: unknown) {
    if (!body || typeof body !== 'object') return undefined;

    const record = body as Record<string, unknown>;
    return parseOptionalDateInput(
        record.metaUserTokenExpiresAt ??
            record.meta_user_token_expires_at ??
            record.userTokenExpiresAt ??
            record.user_token_expires_at
    );
}

export async function POST(request: NextRequest) {
    try {
        const session = await requireAdmin();
        if (!session) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const body = await request.json().catch(() => ({}));
        const items = parseBodyPayload(body);
        const tokenSource = parseImportTokenSource(body);
        const parentToken = parseImportParentToken(body);
        const parentTokenExpiresAt = parseImportParentTokenExpiry(body);
        const encryptedParentToken = parentToken ? encryptMetaAccessToken(parentToken) : null;
        const initialTokenStatus = getInitialMetaTokenStatus({
            tokenSource,
            parentToken,
            expiresAt: parentTokenExpiresAt === undefined ? null : parentTokenExpiresAt,
        });

        if (!items.length) {
            return NextResponse.json(
                { error: 'Paste a JSON object or array with connected Facebook pages' },
                { status: 400 }
            );
        }

        const results = {
            imported: 0,
            updated: 0,
            skipped: 0,
        };

        for (const item of items) {
            const externalId = toText(item.id ?? item.externalId ?? item.page_id);
            const label =
                toText(item.name ?? item.page_name ?? item.label) ||
                (externalId ? `Facebook Page ${externalId}` : '');
            const accessToken = toText(item.access_token ?? item.page_access_token ?? item.token);
            const pageName = toText(item.name ?? item.page_name ?? item.label) || null;

            if (!externalId || !label) {
                results.skipped += 1;
                continue;
            }

            const existing = await prisma.socialAccount.findUnique({
                where: {
                    platform_externalId: {
                        platform: 'FACEBOOK_PAGE',
                        externalId,
                    },
                },
            });

            await prisma.socialAccount.upsert({
                where: {
                    platform_externalId: {
                        platform: 'FACEBOOK_PAGE',
                        externalId,
                    },
                },
                update: {
                    label,
                    pageAccessToken: accessToken || undefined,
                    pageName,
                    notes: accessToken ? 'Imported from JSON payload' : 'Imported without token',
                    isActive: true,
                    tokenSource,
                    metaUserAccessTokenEncrypted: encryptedParentToken,
                    metaUserTokenExpiresAt:
                        parentTokenExpiresAt === undefined ? undefined : parentTokenExpiresAt,
                    metaTokenStatus: initialTokenStatus,
                    metaTokenLastCheckedAt: null,
                    metaTokenLastError: null,
                    connectedById: session.user.id,
                },
                create: {
                    platform: 'FACEBOOK_PAGE',
                    externalId,
                    label,
                    pageAccessToken: accessToken || null,
                    pageName,
                    notes: accessToken ? 'Imported from JSON payload' : 'Imported without token',
                    isActive: true,
                    tokenSource,
                    metaUserAccessTokenEncrypted: encryptedParentToken,
                    metaUserTokenExpiresAt:
                        parentTokenExpiresAt === undefined ? null : parentTokenExpiresAt,
                    metaTokenStatus: initialTokenStatus,
                    metaTokenLastCheckedAt: null,
                    metaTokenLastError: null,
                    connectedById: session.user.id,
                },
            });

            results.imported += 1;
            if (existing) {
                results.updated += 1;
            }
        }

        return NextResponse.json({ success: true, results });
    } catch (error) {
        console.error('Error importing social accounts:', error);
        const message = error instanceof Error ? error.message : 'Failed to import social accounts';
        const status = message.toLowerCase().includes('json') ? 400 : 500;
        return NextResponse.json({ error: message }, { status });
    }
}
