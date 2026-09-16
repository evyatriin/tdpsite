import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { getMetaConnectionStatus } from '@/lib/meta-connection-status';

function isAdminRole(role?: string) {
    return role === 'ADMIN' || role === 'SUPER_ADMIN';
}

export async function GET() {
    try {
        const session = await auth();
        if (!session?.user || !isAdminRole(session.user.role)) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const status = await getMetaConnectionStatus();

        return NextResponse.json({
            success: true,
            ...status,
        });
    } catch (error) {
        console.error('Error fetching Meta connection status:', error);
        return NextResponse.json(
            { error: error instanceof Error ? error.message : 'Failed to fetch Meta connection status' },
            { status: 500 }
        );
    }
}
