import prisma from '@/lib/prisma';

export interface MetaConnectionStatus {
    connectedPageCount: number;
    activePageCount: number;
    usablePageCount: number;
    hasAnyPages: boolean;
    hasUsablePages: boolean;
}

export async function getMetaConnectionStatus() {
    const accounts = await prisma.socialAccount.findMany({
        where: {
            platform: 'FACEBOOK_PAGE',
        },
        select: {
            id: true,
            isActive: true,
            pageAccessToken: true,
        },
    });

    const connectedPageCount = accounts.length;
    const activePageCount = accounts.filter((account) => account.isActive).length;
    const usablePageCount = accounts.filter(
        (account) => account.isActive && typeof account.pageAccessToken === 'string' && account.pageAccessToken.trim().length > 0
    ).length;

    return {
        connectedPageCount,
        activePageCount,
        usablePageCount,
        hasAnyPages: connectedPageCount > 0,
        hasUsablePages: usablePageCount > 0,
    } satisfies MetaConnectionStatus;
}
