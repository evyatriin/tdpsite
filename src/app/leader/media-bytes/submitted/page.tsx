'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import Breadcrumbs from '@/components/Breadcrumbs';

export default function LeaderMediaByteSubmittedPage() {
    const tNav = useTranslations('nav');
    const tMediaBytes = useTranslations('mediaBytes');
    const tComments = useTranslations('comments');

    return (
        <div className="max-w-2xl mx-auto">
            <Breadcrumbs
                items={[
                    { label: tNav('home'), href: '/' },
                    { label: tMediaBytes('title'), href: '/leader-speaks' },
                    { label: tMediaBytes('createMediaByte') },
                ]}
                backHref="/dashboard"
                backLabel={tNav('dashboard')}
            />

            <div className="card">
                <div className="card-body text-center">
                    <div className="w-16 h-16 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center mx-auto text-3xl">
                        ✓
                    </div>
                    <h1 className="text-2xl font-bold mt-4">{tComments('publishedSuccessfully')}</h1>
                    <p className="text-gray-500 mt-3">
                        Your leader message has been published. You can return to the feed or post another video message.
                    </p>
                    <div className="flex flex-wrap justify-center gap-3 mt-6">
                        <Link href="/dashboard" className="btn btn-outline">
                            {tNav('dashboard')}
                        </Link>
                        <Link href="/leader-speaks" className="btn btn-primary">
                            {tMediaBytes('title')}
                        </Link>
                        <Link href="/leader/media-bytes/new" className="btn btn-outline">
                            {tMediaBytes('createMediaByte')}
                        </Link>
                    </div>
                </div>
            </div>
        </div>
    );
}
