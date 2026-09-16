import { createHmac, timingSafeEqual } from 'node:crypto';
import { SocialAccountTokenSource } from '@prisma/client';
import type { Session } from 'next-auth';
import { getInitialMetaTokenStatus } from '@/lib/meta-token-health';
import prisma from '@/lib/prisma';
import { encryptMetaAccessToken } from '@/lib/token-crypto';

const META_GRAPH_API_VERSION = process.env.META_GRAPH_API_VERSION || 'v22.0';
const META_APP_ID = process.env.META_APP_ID || '';
const META_APP_SECRET = process.env.META_APP_SECRET || '';

const DEFAULT_META_SCOPES = [
    'pages_show_list',
    'pages_read_engagement',
    'pages_manage_posts',
];
const META_SCOPES = (process.env.META_OAUTH_SCOPES || DEFAULT_META_SCOPES.join(','))
    .split(',')
    .map((scope) => scope.trim())
    .filter(Boolean);

interface MetaStatePayload {
    userId: string;
    returnTo: string;
    exp: number;
}

interface MetaTokenResponse {
    access_token?: string;
    token_type?: string;
    expires_in?: number;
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
        instagram_business_account?: {
            id: string;
            username?: string;
            name?: string;
        };
    }>;
    error?: {
        message?: string;
    };
}

function getSigningSecret() {
    return process.env.NEXTAUTH_SECRET || process.env.AUTH_SECRET || META_APP_SECRET;
}

function encodeBase64Url(value: string) {
    return Buffer.from(value).toString('base64url');
}

function signState(payload: string) {
    const secret = getSigningSecret();
    if (!secret) {
        throw new Error('NEXTAUTH_SECRET or META_APP_SECRET is required for Meta OAuth state signing');
    }

    return createHmac('sha256', secret).update(payload).digest('base64url');
}

function safeEqual(left: string, right: string) {
    const leftBuffer = Buffer.from(left);
    const rightBuffer = Buffer.from(right);
    return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
}

export function getMetaRedirectUri(origin: string) {
    return `${origin.replace(/\/$/, '')}/api/meta/callback`;
}

export function getConfiguredAppOrigin(fallbackOrigin?: string) {
    const origin = process.env.NEXT_PUBLIC_APP_URL || process.env.NEXTAUTH_URL || fallbackOrigin;

    if (!origin) {
        throw new Error('NEXT_PUBLIC_APP_URL or NEXTAUTH_URL is required for Meta account connection');
    }

    return origin.replace(/\/$/, '');
}

export function assertMetaOAuthConfigured() {
    if (!META_APP_ID || !META_APP_SECRET) {
        throw new Error('META_APP_ID and META_APP_SECRET are required for Meta account connection');
    }
}

export function createMetaState(session: Session, returnTo = '/admin/social-accounts') {
    const payload: MetaStatePayload = {
        userId: session.user.id,
        returnTo,
        exp: Date.now() + 10 * 60 * 1000,
    };
    const encodedPayload = encodeBase64Url(JSON.stringify(payload));
    return `${encodedPayload}.${signState(encodedPayload)}`;
}

export function verifyMetaState(state: string, session: Session): MetaStatePayload {
    const [encodedPayload, signature] = state.split('.');
    if (!encodedPayload || !signature || !safeEqual(signature, signState(encodedPayload))) {
        throw new Error('Invalid Meta connection state');
    }

    const payload = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8')) as MetaStatePayload;
    if (payload.userId !== session.user.id || payload.exp < Date.now()) {
        throw new Error('Expired or mismatched Meta connection state');
    }

    return payload;
}

export function buildMetaAuthorizationUrl(args: {
    origin: string;
    state: string;
}) {
    assertMetaOAuthConfigured();

    const url = new URL(`https://www.facebook.com/${META_GRAPH_API_VERSION}/dialog/oauth`);
    url.searchParams.set('client_id', META_APP_ID);
    url.searchParams.set('redirect_uri', getMetaRedirectUri(args.origin));
    url.searchParams.set('state', args.state);
    url.searchParams.set('scope', META_SCOPES.join(','));
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('auth_type', 'rerequest');

    return url;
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

async function exchangeCodeForUserToken(args: {
    code: string;
    redirectUri: string;
}) {
    const url = new URL(`https://graph.facebook.com/${META_GRAPH_API_VERSION}/oauth/access_token`);
    url.searchParams.set('client_id', META_APP_ID);
    url.searchParams.set('client_secret', META_APP_SECRET);
    url.searchParams.set('redirect_uri', args.redirectUri);
    url.searchParams.set('code', args.code);

    const token = await fetchMetaJson<MetaTokenResponse>(url);
    if (!token.access_token) {
        throw new Error('Meta did not return a user access token');
    }

    return token;
}

async function exchangeForLongLivedUserToken(shortLivedToken: string) {
    const url = new URL(`https://graph.facebook.com/${META_GRAPH_API_VERSION}/oauth/access_token`);
    url.searchParams.set('grant_type', 'fb_exchange_token');
    url.searchParams.set('client_id', META_APP_ID);
    url.searchParams.set('client_secret', META_APP_SECRET);
    url.searchParams.set('fb_exchange_token', shortLivedToken);

    const token = await fetchMetaJson<MetaTokenResponse>(url);
    return {
        access_token: token.access_token || shortLivedToken,
        expires_in: token.expires_in,
        token_type: token.token_type,
    } satisfies MetaTokenResponse;
}

async function fetchManagedPages(userToken: string) {
    const url = new URL(`https://graph.facebook.com/${META_GRAPH_API_VERSION}/me/accounts`);
    url.searchParams.set('fields', 'id,name,access_token,tasks');
    url.searchParams.set('access_token', userToken);

    const accounts = await fetchMetaJson<MetaAccountsResponse>(url);
    return accounts.data || [];
}

export async function connectMetaAccounts(args: {
    code: string;
    origin: string;
    session: Session;
}) {
    assertMetaOAuthConfigured();

    const shortToken = await exchangeCodeForUserToken({
        code: args.code,
        redirectUri: getMetaRedirectUri(args.origin),
    });
    const longLivedToken = await exchangeForLongLivedUserToken(shortToken.access_token || '');
    const userToken = longLivedToken.access_token || shortToken.access_token || '';

    if (!userToken) {
        throw new Error('Meta did not return a long-lived user token');
    }

    const userTokenExpiresAt = longLivedToken.expires_in
        ? new Date(Date.now() + longLivedToken.expires_in * 1000)
        : null;
    const encryptedUserToken = encryptMetaAccessToken(userToken);
    const initialTokenStatus = getInitialMetaTokenStatus({
        tokenSource: SocialAccountTokenSource.OAUTH,
        parentToken: userToken,
        expiresAt: userTokenExpiresAt,
    });
    const pages = await fetchManagedPages(userToken);

    let facebookPages = 0;

    for (const page of pages) {
        if (!page.access_token) continue;

        await prisma.socialAccount.upsert({
            where: {
                platform_externalId: {
                    platform: 'FACEBOOK_PAGE',
                    externalId: page.id,
                },
            },
            update: {
                label: page.name || `Facebook Page ${page.id}`,
                pageName: page.name || null,
                pageAccessToken: page.access_token,
                tokenSource: SocialAccountTokenSource.OAUTH,
                metaUserAccessTokenEncrypted: encryptedUserToken,
                metaUserTokenExpiresAt: userTokenExpiresAt,
                metaTokenStatus: initialTokenStatus,
                metaTokenLastError: null,
                metaPageTokenLastSyncedAt: new Date(),
                notes: page.tasks?.length ? `Meta tasks: ${page.tasks.join(', ')}` : null,
                isActive: true,
                connectedById: args.session.user.id,
            },
            create: {
                platform: 'FACEBOOK_PAGE',
                label: page.name || `Facebook Page ${page.id}`,
                externalId: page.id,
                pageName: page.name || null,
                pageAccessToken: page.access_token,
                tokenSource: SocialAccountTokenSource.OAUTH,
                metaUserAccessTokenEncrypted: encryptedUserToken,
                metaUserTokenExpiresAt: userTokenExpiresAt,
                metaTokenStatus: initialTokenStatus,
                metaTokenLastError: null,
                metaPageTokenLastSyncedAt: new Date(),
                notes: page.tasks?.length ? `Meta tasks: ${page.tasks.join(', ')}` : null,
                isActive: true,
                connectedById: args.session.user.id,
            },
        });
        facebookPages += 1;
    }

    return {
        facebookPages,
        instagramAccounts: 0,
    };
}
