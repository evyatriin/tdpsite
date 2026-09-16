'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import Breadcrumbs from '@/components/Breadcrumbs';

export default function CadreEventSubmittedPage() {
    const searchParams = useSearchParams();
    const tNav = useTranslations('nav');
    const tEvents = useTranslations('events');
    const tComments = useTranslations('comments');
    const eventId = searchParams.get('eventId');
    const status = searchParams.get('status');
    const isApproved = status === 'APPROVED';

    return (
        <div className="max-w-2xl mx-auto">
            <Breadcrumbs
                items={[
                    { label: tNav('home'), href: '/' },
                    { label: tEvents('title'), href: '/events' },
                    { label: tEvents('createEvent') },
                ]}
                backHref="/dashboard"
                backLabel={tNav('dashboard')}
            />

            <div className="card">
                <div className="card-body text-center">
                    <div className="w-16 h-16 rounded-full bg-green-100 text-green-700 flex items-center justify-center mx-auto text-3xl">
                        ✓
                    </div>
                    <h1 className="text-2xl font-bold mt-4">
                        {isApproved ? tComments('publishedSuccessfully') : tComments('submittedForReview')}
                    </h1>
                    <p className="text-gray-500 mt-3">
                        {isApproved
                            ? 'Your event is live and can be opened from the public events page.'
                            : 'Your event has been sent to moderation. Once approved, it will appear in the public events feed.'}
                    </p>
                    <div className="flex flex-wrap justify-center gap-3 mt-6">
                        <Link href="/dashboard" className="btn btn-outline">
                            {tNav('dashboard')}
                        </Link>
                        <Link href="/events" className="btn btn-primary">
                            {tEvents('browseAll')}
                        </Link>
                        {isApproved && eventId ? (
                            <Link href={`/events/${eventId}`} className="btn btn-outline">
                                {tEvents('viewDetails')}
                            </Link>
                        ) : null}
                    </div>
                </div>
            </div>
        </div>
    );
}
