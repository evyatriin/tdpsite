import { SocialAccountTokenSource, type SocialAccount, type User } from '@prisma/client';

type SocialAccountWithConnection = SocialAccount & {
    connectedBy?: Pick<User, 'id' | 'name' | 'role'> | null;
};

export function normalizeOptionalText(value: unknown) {
    if (typeof value !== 'string') return null;

    const trimmed = value.trim();
    return trimmed || null;
}

export function parseOptionalDateInput(value: unknown) {
    if (value === undefined) return undefined;
    if (value === null || value === '') return null;

    const parsed = new Date(String(value));
    if (Number.isNaN(parsed.getTime())) {
        throw new Error('Invalid date value');
    }

    return parsed;
}

export function isSocialAccountTokenSource(value: unknown): value is SocialAccountTokenSource {
    return (
        value === SocialAccountTokenSource.OAUTH ||
        value === SocialAccountTokenSource.SYSTEM_USER ||
        value === SocialAccountTokenSource.MANUAL
    );
}

export function serializeSocialAccount(account: SocialAccountWithConnection) {
    return {
        id: account.id,
        platform: account.platform,
        label: account.label,
        externalId: account.externalId,
        pageName: account.pageName,
        notes: account.notes,
        isActive: account.isActive,
        tokenSource: account.tokenSource,
        metaUserTokenExpiresAt: account.metaUserTokenExpiresAt,
        metaTokenLastCheckedAt: account.metaTokenLastCheckedAt,
        metaTokenStatus: account.metaTokenStatus,
        metaTokenLastError: account.metaTokenLastError,
        metaPageTokenLastSyncedAt: account.metaPageTokenLastSyncedAt,
        hasPageAccessToken: Boolean(account.pageAccessToken),
        hasMetaUserAccessToken: Boolean(account.metaUserAccessTokenEncrypted),
        createdAt: account.createdAt,
        updatedAt: account.updatedAt,
        connectedBy: account.connectedBy || null,
    };
}
