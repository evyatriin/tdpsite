'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import Breadcrumbs from '@/components/Breadcrumbs';
import EventCard from '@/components/EventCard';
import FilterBar from '@/components/FilterBar';
import type { Event } from '@/types';

export default function EventsPage() {
    const tEvents = useTranslations('events');
    const tCommon = useTranslations('common');
    const [events, setEvents] = useState<Event[]>([]);
    const [loading, setLoading] = useState(true);
    const [page, setPage] = useState(1);
    const [totalPages, setTotalPages] = useState(1);
    const [filters, setFilters] = useState<{
        state?: string;
        district?: string;
        constituency?: string;
        category?: string;
    }>({});

    useEffect(() => {
        const params = new URLSearchParams();
        if (filters.state) params.append('state', filters.state);
        if (filters.district) params.append('district', filters.district);
        if (filters.constituency) params.append('constituency', filters.constituency);
        if (filters.category) params.append('category', filters.category);
        params.append('limit', '12');
        params.append('page', String(page));

        fetch(`/api/events?${params.toString()}`)
            .then((res) => res.json())
            .then((data) => {
                setEvents(data.items || []);
                setTotalPages(data.totalPages || 1);
                setLoading(false);
            })
            .catch((error) => {
                console.error('Error fetching events:', error);
                setLoading(false);
            });
    }, [filters, page]);

    const handleFilterChange = useCallback((newFilters: typeof filters) => {
        setLoading(true);
        setFilters(newFilters);
        setPage(1);
    }, []);

    return (
        <>
            <Breadcrumbs
                items={[
                    { label: tCommon('home'), href: '/' },
                    { label: tEvents('title') },
                ]}
                title={tEvents('title')}
                description={tEvents('browseAll')}
            />

            <FilterBar onFilterChange={handleFilterChange} />

            {loading ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
                    {[1, 2, 3, 4, 5, 6].map((item) => (
                        <div key={item} className="card">
                            <div className="skeleton" style={{ aspectRatio: '16/9' }} />
                            <div className="p-3">
                                <div className="skeleton" style={{ height: '16px', width: '80%', marginBottom: '6px' }} />
                                <div className="skeleton" style={{ height: '12px', width: '60%' }} />
                            </div>
                        </div>
                    ))}
                </div>
            ) : events.length > 0 ? (
                <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
                        {events.map((event) => (
                            <EventCard key={event.id} event={event} />
                        ))}
                    </div>

                    {totalPages > 1 ? (
                        <div className="flex justify-center gap-2 mt-8">
                            <button
                                type="button"
                                onClick={() => {
                                    setLoading(true);
                                    setPage((current) => Math.max(1, current - 1));
                                }}
                                disabled={page === 1}
                                className="btn btn-outline btn-sm"
                            >
                                Previous
                            </button>
                            <span className="flex items-center px-4">
                                Page {page} of {totalPages}
                            </span>
                            <button
                                type="button"
                                onClick={() => {
                                    setLoading(true);
                                    setPage((current) => Math.min(totalPages, current + 1));
                                }}
                                disabled={page === totalPages}
                                className="btn btn-outline btn-sm"
                            >
                                Next
                            </button>
                        </div>
                    ) : null}
                </>
            ) : (
                <div className="empty-state">
                    <svg className="empty-state-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
                        <line x1="16" y1="2" x2="16" y2="6" />
                        <line x1="8" y1="2" x2="8" y2="6" />
                        <line x1="3" y1="10" x2="21" y2="10" />
                    </svg>
                    <h3 className="empty-state-title">{tCommon('noResults')}</h3>
                    <p className="empty-state-text">{tEvents('noFilteredResults')}</p>
                </div>
            )}
        </>
    );
}
