import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import prisma from '@/lib/prisma';

function isAdminRole(role?: string) {
    return role === 'ADMIN' || role === 'SUPER_ADMIN';
}

export async function GET() {
    try {
        const session = await auth();
        if (!session?.user || !isAdminRole(session.user.role)) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const [totalEvents, totalUsers, pendingEvents, totalMediaBytes] = await Promise.all([
            prisma.event.count(),
            prisma.user.count(),
            prisma.event.count({ where: { status: 'PENDING' } }),
            prisma.mediaByte.count(),
        ]);

        return NextResponse.json({
            totalEvents,
            totalUsers,
            pendingEvents,
            totalMediaBytes,
        });
    } catch (error) {
        console.error('Error fetching admin stats:', error);
        return NextResponse.json({ error: 'Failed to fetch stats' }, { status: 500 });
    }
}
