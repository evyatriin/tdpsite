import {
    MetaTokenStatus,
    SocialAccountTokenSource,
    type SocialAccount,
} from '@prisma/client';
import prisma from '@/lib/prisma';
import { decryptMetaAccessToken } from '@/lib/token-crypto';

const META_GRAPH_API_VERSION = process.env.META_GRAPH_API_VERSION || 'v22.0';
const META_APP_ID = process.env.META_APP_ID || '';
const META_APP_SECRET = process.env.META_APP_SECRET || '';
const META_TOKEN_EXPIRING_WINDOW_HOURS = Math.max(
    1,
    parseInt(process.env.META_TOKEN_EXPIRING_WINDOW_HOURS || '72', 10)
);

interface MetaDebugTokenResponse {
    data?: {
        app_id?: string;
        type?: string;
        application?: string;
        expires_at?: number;
        is_valid?: boolean;
        issued_at?: number;
        scopes?: string[];
        granular_scopes?: Array<{
            scope?: string;
            target_ids?: string[];
        }>;
        user_id?: string;
        error?: {
            message?: string;
        };
    };
    error?: {
        message?: string;
    };
}

interface MetaAccountsResponse {
    data?: Array<{
        id: string;
        name?: string;
        access_token?: string;
        tasks?: string[];
    }>;
    error?: {
        message?: string;
    };
}

interface TokenHealthResult {
    accountId: string;
    externalId: string;
    label: string;
    tokenSource: SocialAccountTokenSource;
    status: MetaTokenStatus;
    error: string | null;
    pageTokenSynced: boolean;
}

function assertMetaAppCredentials() {
    if (!META_APP_ID || !META_APP_SECRET) {
        throw new Error('META_APP_ID and META_APP_SECRET are required for Meta token health checks');
    }
}

function getMetaAppAccessToken() {
    assertMetaAppCredentials();
    return `${META_APP_ID}|${META_APP_SECRET}`;
}

function getExpiryDate(unixSeconds?: number | null) {
    if (!unixSeconds || unixSeconds <= 0) return null;
    return new Date(unixSeconds * 1000);
}

export function deriveMetaTokenStatus(args: {
    hasParentToken: boolean;
    expiresAt?: Date | null;
    isValid?: boolean;
    now?: Date;
}) {
    const now = args.now || new Date();

    if (!args.hasParentToken) {
        return MetaTokenStatus.MISSING;
    }

    if (args.isValid === false) {
        return MetaTokenStatus.INVALID;
    }

    if (args.expiresAt && args.expiresAt.getTime() <= now.getTime()) {
        return MetaTokenStatus.EXPIRED;
    }

    if (args.expiresAt) {
        const expiringAt = now.getTime() + META_TOKEN_EXPIRING_WINDOW_HOURS * 60 * 60 * 1000;
        if (args.expiresAt.getTime() <= expiringAt) {
            return MetaTokenStatus.EXPIRING;
        }
    }

    return MetaTokenStatus.HEALTHY;
}

export function getInitialMetaTokenStatus(args: {
    tokenSource: SocialAccountTokenSource;
    parentToken?: string | null;
    expiresAt?: Date | null;
    now?: Date;
}) {
    if (args.tokenSource === SocialAccountTokenSource.MANUAL && !args.parentToken) {
        return MetaTokenStatus.MISSING;
    }

    return deriveMetaTokenStatus({
        hasParentToken: Boolean(args.parentToken),
        expiresAt: args.expiresAt,
        now: args.now,
    });
}

async function fetchMetaJson<T>(url: URL) {
    const response = await fetch(url);
    const payload = (await response.json().catch(() => ({}))) as T & {
        error?: { message?: string };
    };

    if (!response.ok || payload.error) {
        throw new Error(payload.error?.message || 'Meta API request failed');
    }

    return payload;
}

async function debugMetaToken(inputToken: string) {
    const url = new URL(`https://graph.facebook.com/${META_GRAPH_API_VERSION}/debug_token`);
    url.searchParams.set('input_token', inputToken);
    url.searchParams.set('access_token', getMetaAppAccessToken());

    const payload = await fetchMetaJson<MetaDebugTokenResponse>(url);
    return payload.data;
}

async function fetchManagedPages(parentToken: string) {
    const url = new URL(`https://graph.facebook.com/${META_GRAPH_API_VERSION}/me/accounts`);
    url.searchParams.set('fields', 'id,name,access_token,tasks');
    url.searchParams.set('access_token', parentToken);

    const payload = await fetchMetaJson<MetaAccountsResponse>(url);
    return payload.data || [];
}

async function updateMissingParentTokenAccount(account: SocialAccount, checkedAt: Date) {
    const error =
        account.tokenSource === SocialAccountTokenSource.MANUAL
            ? null
            : 'Reconnect Meta and store a long-lived parent token for hourly token health checks.';

    await prisma.socialAccount.update({
        where: { id: account.id },
        data: {
            metaTokenStatus: MetaTokenStatus.MISSING,
            metaTokenLastCheckedAt: checkedAt,
            metaTokenLastError: error,
        },
    });

    return {
        accountId: account.id,
        externalId: account.externalId,
        label: account.label,
        tokenSource: account.tokenSource,
        status: MetaTokenStatus.MISSING,
        error,
        pageTokenSynced: false,
    } satisfies TokenHealthResult;
}

async function syncAccountGroup(accounts: SocialAccount[], checkedAt: Date) {
    const [primaryAccount] = accounts;

    if (!primaryAccount?.metaUserAccessTokenEncrypted) {
        return Promise.all(accounts.map((account) => updateMissingParentTokenAccount(account, checkedAt)));
    }

    let parentToken = '';

    try {
        parentToken = decryptMetaAccessToken(primaryAccount.metaUserAccessTokenEncrypted);
    } catch (error) {
        const message =
            error instanceof Error ? error.message : 'Unable to decrypt the stored Meta parent token';

        await prisma.socialAccount.updateMany({
            where: { id: { in: accounts.map((account) => account.id) } },
            data: {
                metaTokenStatus: MetaTokenStatus.INVALID,
                metaTokenLastCheckedAt: checkedAt,
                metaTokenLastError: message,
            },
        });

        return accounts.map(
            (account) =>
                ({
                    accountId: account.id,
                    externalId: account.externalId,
                    label: account.label,
                    tokenSource: account.tokenSource,
                    status: MetaTokenStatus.INVALID,
                    error: message,
                    pageTokenSynced: false,
                }) satisfies TokenHealthResult
        );
    }

    let debugData: Awaited<ReturnType<typeof debugMetaToken>> | undefined;

    try {
        debugData = await debugMetaToken(parentToken);
    } catch (error) {
        const message =
            error instanceof Error ? error.message : 'Failed to validate the stored Meta parent token';

        await prisma.socialAccount.updateMany({
            where: { id: { in: accounts.map((account) => account.id) } },
            data: {
                metaTokenStatus: MetaTokenStatus.INVALID,
                metaTokenLastCheckedAt: checkedAt,
                metaTokenLastError: message,
            },
        });

        return accounts.map(
            (account) =>
                ({
                    accountId: account.id,
                    externalId: account.externalId,
                    label: account.label,
                    tokenSource: account.tokenSource,
                    status: MetaTokenStatus.INVALID,
                    error: message,
                    pageTokenSynced: false,
                }) satisfies TokenHealthResult
        );
    }

    const expiresAt = getExpiryDate(debugData?.expires_at);
    const status = deriveMetaTokenStatus({
        hasParentToken: true,
        expiresAt,
        isValid: debugData?.is_valid,
        now: checkedAt,
    });

    let pagesById = new Map<string, Awaited<ReturnType<typeof fetchManagedPages>>[number]>();
    let syncError: string | null = null;

    if (status !== MetaTokenStatus.INVALID && primaryAccount.tokenSource === SocialAccountTokenSource.OAUTH) {
        try {
            const pages = await fetchManagedPages(parentToken);
            pagesById = new Map(pages.map((page) => [page.id, page]));
        } catch (error) {
            syncError =
                error instanceof Error ? error.message : 'Failed to re-sync Facebook Page tokens from Meta';
        }
    }

    const results: TokenHealthResult[] = [];

    for (const account of accounts) {
        const updateData: {
            metaUserTokenExpiresAt: Date | null;
            metaTokenStatus: MetaTokenStatus;
            metaTokenLastCheckedAt: Date;
            metaTokenLastError: string | null;
            pageAccessToken?: string | null;
            pageName?: string | null;
            metaPageTokenLastSyncedAt?: Date;
        } = {
            metaUserTokenExpiresAt: expiresAt,
            metaTokenStatus: status,
            metaTokenLastCheckedAt: checkedAt,
            metaTokenLastError: syncError,
        };

        let pageTokenSynced = false;

        if (
            account.tokenSource === SocialAccountTokenSource.OAUTH &&
            status !== MetaTokenStatus.INVALID &&
            !syncError
        ) {
            const page = pagesById.get(account.externalId);

            if (page?.access_token) {
                updateData.pageAccessToken = page.access_token;
                updateData.pageName = page.name || account.pageName;
                updateData.metaPageTokenLastSyncedAt = checkedAt;
                updateData.metaTokenLastError = null;
                pageTokenSynced = true;
            } else {
                updateData.metaTokenLastError =
                    'The parent Meta token is valid, but this page is no longer returned by /me/accounts.';
            }
        }

        if (
            account.tokenSource === SocialAccountTokenSource.SYSTEM_USER &&
            status !== MetaTokenStatus.INVALID &&
            !account.pageAccessToken
        ) {
            updateData.metaTokenLastError =
                'System user token is healthy. Add the page-level publishing token or extend the system-user sync flow for this page.';
        }

        if (
            account.tokenSource === SocialAccountTokenSource.MANUAL &&
            !account.metaUserAccessTokenEncrypted &&
            account.pageAccessToken
        ) {
            updateData.metaTokenLastError = null;
        }

        await prisma.socialAccount.update({
            where: { id: account.id },
            data: updateData,
        });

        results.push({
            accountId: account.id,
            externalId: account.externalId,
            label: account.label,
            tokenSource: account.tokenSource,
            status,
            error: updateData.metaTokenLastError,
            pageTokenSynced,
        });
    }

    return results;
}

export async function refreshMetaTokenHealth(args?: {
    accountIds?: string[];
    limit?: number;
    includeInactive?: boolean;
}) {
    const checkedAt = new Date();
    const where = {
        platform: 'FACEBOOK_PAGE' as const,
        ...(args?.includeInactive ? {} : { isActive: true }),
        ...(args?.accountIds?.length ? { id: { in: args.accountIds } } : {}),
    };

    const accounts = await prisma.socialAccount.findMany({
        where,
        orderBy: [{ updatedAt: 'asc' }, { createdAt: 'asc' }],
        ...(args?.limit ? { take: args.limit } : {}),
    });

    const groups = new Map<string, SocialAccount[]>();
    const standaloneAccounts: SocialAccount[] = [];

    for (const account of accounts) {
        if (!account.metaUserAccessTokenEncrypted) {
            standaloneAccounts.push(account);
            continue;
        }

        const groupKey = `${account.tokenSource}:${account.metaUserAccessTokenEncrypted}`;
        const existing = groups.get(groupKey) || [];
        existing.push(account);
        groups.set(groupKey, existing);
    }

    const results: TokenHealthResult[] = [];

    for (const account of standaloneAccounts) {
        results.push(await updateMissingParentTokenAccount(account, checkedAt));
    }

    for (const groupAccounts of groups.values()) {
        const groupResults = await syncAccountGroup(groupAccounts, checkedAt);
        results.push(...groupResults);
    }

    return {
        success: true,
        checkedAt: checkedAt.toISOString(),
        checkedAccounts: results.length,
        healthy: results.filter((item) => item.status === MetaTokenStatus.HEALTHY).length,
        expiring: results.filter((item) => item.status === MetaTokenStatus.EXPIRING).length,
        expired: results.filter((item) => item.status === MetaTokenStatus.EXPIRED).length,
        invalid: results.filter((item) => item.status === MetaTokenStatus.INVALID).length,
        missing: results.filter((item) => item.status === MetaTokenStatus.MISSING).length,
        pageTokensSynced: results.filter((item) => item.pageTokenSynced).length,
        results,
    };
}
