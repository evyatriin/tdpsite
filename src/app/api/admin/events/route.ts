import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { auth } from '@/lib/auth';
import prisma from '@/lib/prisma';

function isAdminRole(role?: string) {
    return role === 'ADMIN' || role === 'SUPER_ADMIN';
}

export async function GET(request: NextRequest) {
    try {
        const session = await auth();
        if (!session?.user || !isAdminRole(session.user.role)) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const { searchParams } = new URL(request.url);
        const status = searchParams.get('status') || undefined;
        const page = parseInt(searchParams.get('page') || '1');
        const limit = parseInt(searchParams.get('limit') || '50');
        const skip = (page - 1) * limit;

        const where: Prisma.EventWhereInput = status
            ? { status: status as 'PENDING' | 'APPROVED' | 'REJECTED' }
            : {};

        const [events, total] = await Promise.all([
            prisma.event.findMany({
                where,
                include: {
                    user: {
                        select: { id: true, name: true },
                    },
                    images: {
                        orderBy: { order: 'asc' },
                    },
                    socialLinks: true,
                    _count: {
                        select: { comments: true },
                    },
                },
                orderBy: { createdAt: 'desc' },
                skip,
                take: limit,
            }),
            prisma.event.count({ where }),
        ]);

        return NextResponse.json({
            items: events,
            total,
            page,
            pageSize: limit,
            totalPages: Math.ceil(total / limit),
        });
    } catch (error) {
        console.error('Error fetching admin events:', error);
        return NextResponse.json({ error: 'Failed to fetch events' }, { status: 500 });
    }
}
