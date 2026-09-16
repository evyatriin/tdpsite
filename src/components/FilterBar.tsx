'use client';

import { useState, useEffect } from 'react';
import { useTranslations } from 'next-intl';
import type { State, District, Constituency } from '@/types';

interface FilterBarProps {
    onFilterChange: (filters: {
        state?: string;
        district?: string;
        constituency?: string;
        category?: string;
    }) => void;
}

export default function FilterBar({ onFilterChange }: FilterBarProps) {
    const t = useTranslations('common');
    const tEvents = useTranslations('events');

    const [states, setStates] = useState<State[]>([]);
    const [districts, setDistricts] = useState<District[]>([]);
    const [constituencies, setConstituencies] = useState<Constituency[]>([]);

    const [selectedStateId, setSelectedStateId] = useState('');
    const [selectedDistrictId, setSelectedDistrictId] = useState('');
    const [selectedConstituencyId, setSelectedConstituencyId] = useState('');
    const [selectedCategory, setSelectedCategory] = useState('');

    const categories = [
        { value: 'OUTREACH', label: tEvents('categories.OUTREACH') },
        { value: 'WELFARE', label: tEvents('categories.WELFARE') },
        { value: 'MEETING', label: tEvents('categories.MEETING') },
        { value: 'PROTEST', label: tEvents('categories.PROTEST') },
        { value: 'SOCIAL_SERVICE', label: tEvents('categories.SOCIAL_SERVICE') },
    ];

    // Fetch states on mount
    useEffect(() => {
        fetch('/api/locations/states')
            .then((res) => res.json())
            .then((data) => setStates(data.items || []))
            .catch(console.error);
    }, []);

    // Fetch districts when state changes
    useEffect(() => {
        if (!selectedStateId) return;

        fetch(`/api/locations/districts?stateId=${selectedStateId}`)
            .then((res) => res.json())
            .then((data) => setDistricts(data.items || []))
            .catch(console.error);
    }, [selectedStateId]);

    // Fetch constituencies when district changes
    useEffect(() => {
        if (!selectedDistrictId) return;

        fetch(`/api/locations/constituencies?districtId=${selectedDistrictId}`)
            .then((res) => res.json())
            .then((data) => setConstituencies(data.items || []))
            .catch(console.error);
    }, [selectedDistrictId]);

    // Notify parent of filter changes
    useEffect(() => {
        const selectedState = states.find((state) => state.id === selectedStateId)?.name;
        const selectedDistrict = districts.find((district) => district.id === selectedDistrictId)?.name;
        const selectedConstituency = constituencies.find((constituency) => constituency.id === selectedConstituencyId)?.name;

        onFilterChange({
            state: selectedState || undefined,
            district: selectedDistrict || undefined,
            constituency: selectedConstituency || undefined,
            category: selectedCategory || undefined,
        });
    }, [selectedStateId, selectedDistrictId, selectedConstituencyId, selectedCategory, states, districts, constituencies, onFilterChange]);

    const handleStateChange = (stateId: string) => {
        setSelectedStateId(stateId);
        setSelectedDistrictId('');
        setSelectedConstituencyId('');
        setDistricts([]);
        setConstituencies([]);
    };

    const handleDistrictChange = (districtId: string) => {
        setSelectedDistrictId(districtId);
        setSelectedConstituencyId('');
        setConstituencies([]);
    };

    return (
        <div className="filter-bar">
            <div className="filter-bar-container">
                <select
                    className="filter-select"
                    value={selectedStateId}
                    onChange={(e) => handleStateChange(e.target.value)}
                >
                    <option value="">{t('allStates')}</option>
                    {states.map((state) => (
                        <option key={state.id} value={state.id}>
                            {state.name}
                        </option>
                    ))}
                </select>

                <select
                    className="filter-select"
                    value={selectedDistrictId}
                    onChange={(e) => handleDistrictChange(e.target.value)}
                    disabled={!selectedStateId}
                >
                    <option value="">{t('allDistricts')}</option>
                    {districts.map((district) => (
                        <option key={district.id} value={district.id}>
                            {district.name}
                        </option>
                    ))}
                </select>

                <select
                    className="filter-select"
                    value={selectedConstituencyId}
                    onChange={(e) => setSelectedConstituencyId(e.target.value)}
                    disabled={!selectedDistrictId}
                >
                    <option value="">{t('allConstituencies')}</option>
                    {constituencies.map((constituency) => (
                        <option key={constituency.id} value={constituency.id}>
                            {constituency.name}
                        </option>
                    ))}
                </select>

                <select
                    className="filter-select"
                    value={selectedCategory}
                    onChange={(e) => setSelectedCategory(e.target.value)}
                >
                    <option value="">{t('allCategories')}</option>
                    {categories.map((cat) => (
                        <option key={cat.value} value={cat.value}>
                            {cat.label}
                        </option>
                    ))}
                </select>
            </div>
        </div>
    );
}
