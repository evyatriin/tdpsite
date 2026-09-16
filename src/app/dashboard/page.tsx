'use client';

import { useSession } from 'next-auth/react';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';

export default function DashboardPage() {
    const { data: session, status } = useSession();
    const router = useRouter();
    const t = useTranslations('nav');
    const tEvents = useTranslations('events');
    const tMediaBytes = useTranslations('mediaBytes');
    const [metaGuardChecking, setMetaGuardChecking] = useState(false);

    useEffect(() => {
        if (status === 'unauthenticated') {
            router.push('/login');
        }
    }, [status, router]);

    useEffect(() => {
        if (status !== 'authenticated') return;

        const role = session?.user?.role;
        if (role !== 'ADMIN' && role !== 'SUPER_ADMIN') return;

        let cancelled = false;

        const ensureMetaPages = async () => {
            setMetaGuardChecking(true);
            try {
                const response = await fetch('/api/admin/meta-connection-status');
                const data = await response.json().catch(() => null);

                if (!response.ok) {
                    throw new Error(data?.error || 'Failed to check Meta connection status');
                }

                if (!cancelled && !data?.hasUsablePages) {
                    const returnTo = '/admin/social-accounts?metaOnboarding=1';
                    router.replace(`/api/meta/connect?returnTo=${encodeURIComponent(returnTo)}`);
                    return;
                }
            } catch (error) {
                console.error('Error checking Meta page connection status:', error);
            } finally {
                if (!cancelled) {
                    setMetaGuardChecking(false);
                }
            }
        };

        ensureMetaPages();

        return () => {
            cancelled = true;
        };
    }, [status, session, router]);

    if (status === 'loading' || metaGuardChecking) {
        return (
            <div className="flex items-center justify-center min-h-[60vh]">
                <div className="animate-spin w-8 h-8 border-4 border-primary border-t-transparent rounded-full" />
            </div>
        );
    }

    if (!session) {
        return null;
    }

    const role = session.user.role;
    const actions =
        role === 'CADRE'
            ? [
                {
                    href: '/cadre/events/new',
                    title: tEvents('createEvent'),
                    description: 'Submit a ground activity post with photos for review.',
                    accent: 'bg-green-100',
                    icon: (
                        <>
                            <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
                            <line x1="16" y1="2" x2="16" y2="6" />
                            <line x1="8" y1="2" x2="8" y2="6" />
                            <line x1="3" y1="10" x2="21" y2="10" />
                            <line x1="12" y1="14" x2="12" y2="18" />
                            <line x1="10" y1="16" x2="14" y2="16" />
                        </>
                    ),
                    iconClass: 'text-green-600',
                },
                {
                    href: '/events',
                    title: 'Browse Events',
                    description: 'See all approved activity posts across Telangana and beyond.',
                    accent: 'bg-yellow-100',
                    icon: (
                        <>
                            <rect x="3" y="3" width="7" height="7" />
                            <rect x="14" y="3" width="7" height="7" />
                            <rect x="14" y="14" width="7" height="7" />
                            <rect x="3" y="14" width="7" height="7" />
                        </>
                    ),
                    iconClass: 'text-yellow-700',
                },
            ]
            : role === 'LEADER'
                ? [
                    {
                        href: '/leader/media-bytes/new',
                        title: tMediaBytes('createMediaByte'),
                        description: 'Share a fresh video message with supporters.',
                        accent: 'bg-blue-100',
                        icon: (
                            <>
                                <polygon points="23 7 16 12 23 17 23 7" />
                                <rect x="1" y="5" width="15" height="14" rx="2" ry="2" />
                            </>
                        ),
                        iconClass: 'text-blue-600',
                    },
                    {
                        href: '/leader-speaks',
                        title: 'Leader Speaks Feed',
                        description: 'Review recent leader messages and public-facing videos.',
                        accent: 'bg-indigo-100',
                        icon: (
                            <>
                                <path d="M4 5h16v10H4z" />
                                <path d="M10 9l5 3-5 3z" />
                            </>
                        ),
                        iconClass: 'text-indigo-700',
                    },
                ]
                : role === 'ADMIN' || role === 'SUPER_ADMIN'
                    ? [
                        {
                            href: '/admin',
                            title: t('admin'),
                            description: 'Manage users, content, queues, and settings.',
                            accent: 'bg-purple-100',
                            icon: (
                                <path d="M12 20h9M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
                            ),
                            iconClass: 'text-purple-600',
                        },
                        {
                            href: '/admin/analytics',
                            title: 'Analytics',
                            description: 'Track moderation load, publishing, and growth.',
                            accent: 'bg-yellow-100',
                            icon: (
                                <>
                                    <line x1="18" y1="20" x2="18" y2="10" />
                                    <line x1="12" y1="20" x2="12" y2="4" />
                                    <line x1="6" y1="20" x2="6" y2="14" />
                                </>
                            ),
                            iconClass: 'text-yellow-700',
                        },
                        {
                            href: '/events',
                            title: 'Public Events',
                            description: 'Open the public event archive exactly as users see it.',
                            accent: 'bg-gray-100',
                            icon: (
                                <>
                                    <rect x="3" y="3" width="7" height="7" />
                                    <rect x="14" y="3" width="7" height="7" />
                                    <rect x="14" y="14" width="7" height="7" />
                                    <rect x="3" y="14" width="7" height="7" />
                                </>
                            ),
                            iconClass: 'text-gray-600',
                        },
                    ]
                    : [
                        {
                            href: '/',
                            title: 'View Feed',
                            description: 'Browse all events and activity updates.',
                            accent: 'bg-gray-100',
                            icon: (
                                <>
                                    <rect x="3" y="3" width="7" height="7" />
                                    <rect x="14" y="3" width="7" height="7" />
                                    <rect x="14" y="14" width="7" height="7" />
                                    <rect x="3" y="14" width="7" height="7" />
                                </>
                            ),
                            iconClass: 'text-gray-600',
                        },
                    ];

    return (
        <div className="max-w-4xl mx-auto">
            <div className="section-header">
                <h1 className="section-title">Welcome, {session.user.name}!</h1>
            </div>

            <div className="card mb-6">
                <div className="card-body">
                    <div className="flex items-center gap-4 mb-4">
                        <div className="w-16 h-16 bg-primary rounded-full flex items-center justify-center text-2xl font-bold">
                            {session.user.name.charAt(0).toUpperCase()}
                        </div>
                        <div>
                            <h2 className="text-xl font-semibold">{session.user.name}</h2>
                            <p className="text-gray-500">{session.user.mobile}</p>
                            <span className="badge badge-info mt-1">{role}</span>
                        </div>
                    </div>
                </div>
            </div>

            <div className={`grid grid-cols-1 ${actions.length > 1 ? 'md:grid-cols-2' : ''} lg:grid-cols-3 gap-6`}>
                {actions.map((action) => (
                    <Link key={action.href} href={action.href} className="card hover:shadow-xl transition-shadow">
                        <div className="card-body flex items-center gap-4">
                            <div className={`w-12 h-12 ${action.accent} rounded-full flex items-center justify-center`}>
                                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={action.iconClass}>
                                    {action.icon}
                                </svg>
                            </div>
                            <div>
                                <h3 className="font-semibold">{action.title}</h3>
                                <p className="text-sm text-gray-500">{action.description}</p>
                            </div>
                        </div>
                    </Link>
                ))}
            </div>
        </div>
    );
}
