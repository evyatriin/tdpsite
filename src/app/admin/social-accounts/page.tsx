'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { formatDistanceToNow } from 'date-fns';

type Platform = 'FACEBOOK_PAGE';
type TokenSource = 'OAUTH' | 'SYSTEM_USER' | 'MANUAL';
type TokenHealthStatus = 'HEALTHY' | 'EXPIRING' | 'EXPIRED' | 'INVALID' | 'MISSING';

interface SocialAccountItem {
    id: string;
    platform: Platform;
    label: string;
    externalId: string;
    pageName?: string | null;
    notes?: string | null;
    isActive: boolean;
    tokenSource: TokenSource;
    metaUserTokenExpiresAt?: string | null;
    metaTokenLastCheckedAt?: string | null;
    metaTokenStatus: TokenHealthStatus;
    metaTokenLastError?: string | null;
    metaPageTokenLastSyncedAt?: string | null;
    hasPageAccessToken: boolean;
    hasMetaUserAccessToken: boolean;
    createdAt: string;
    updatedAt: string;
}

const emptyForm = {
    label: '',
    externalId: '',
    pageAccessToken: '',
    pageName: '',
    notes: '',
    isActive: true,
    tokenSource: 'MANUAL' as TokenSource,
    metaUserAccessToken: '',
    metaUserTokenExpiresAt: '',
};

function formatTokenSource(tokenSource: TokenSource) {
    if (tokenSource === 'SYSTEM_USER') return 'System User';
    if (tokenSource === 'OAUTH') return 'OAuth';
    return 'Manual';
}

function getTokenStatusBadgeClass(item: SocialAccountItem) {
    if (item.tokenSource === 'MANUAL' && !item.hasMetaUserAccessToken) {
        return 'badge-outline';
    }

    switch (item.metaTokenStatus) {
        case 'HEALTHY':
            return 'badge-success';
        case 'EXPIRING':
            return 'badge-warning';
        case 'EXPIRED':
        case 'INVALID':
            return 'badge-error';
        default:
            return 'badge-outline';
    }
}

function getTokenStatusLabel(item: SocialAccountItem) {
    if (item.tokenSource === 'MANUAL' && !item.hasMetaUserAccessToken) {
        return 'Manual token';
    }

    switch (item.metaTokenStatus) {
        case 'HEALTHY':
            return 'Healthy';
        case 'EXPIRING':
            return 'Expiring soon';
        case 'EXPIRED':
            return 'Expired';
        case 'INVALID':
            return 'Invalid';
        default:
            return 'Missing parent token';
    }
}

export default function SocialAccountsPage() {
    const [items, setItems] = useState<SocialAccountItem[]>([]);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [editingId, setEditingId] = useState<string | null>(null);
    const [form, setForm] = useState(emptyForm);
    const [metaMessage, setMetaMessage] = useState<string | null>(null);
    const [metaError, setMetaError] = useState<string | null>(null);
    const [importJson, setImportJson] = useState('');
    const [importSaving, setImportSaving] = useState(false);
    const [importMessage, setImportMessage] = useState<string | null>(null);
    const [importError, setImportError] = useState<string | null>(null);

    const loadAccounts = useCallback(async () => {
        setLoading(true);
        try {
            const response = await fetch('/api/admin/social-accounts');
            const data = await response.json();
            setItems((data.items || []).filter((item: SocialAccountItem) => item.platform === 'FACEBOOK_PAGE'));
        } catch (error) {
            console.error('Error fetching social accounts:', error);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        loadAccounts();
    }, [loadAccounts]);

    useEffect(() => {
        const params = new URLSearchParams(window.location.search);
        const connected = params.get('metaConnected');
        const error = params.get('metaError');
        const onboarding = params.get('metaOnboarding');

        if (connected) setMetaMessage(`Connected ${connected}`);
        if (error) setMetaError(error);
        if (onboarding && !connected && !error) {
            setMetaMessage(
                'Connect Facebook Pages to import the pages this admin user manages. After Meta returns, the app will store the pages automatically from /me/accounts.'
            );
        }
    }, []);

    const resetForm = () => {
        setEditingId(null);
        setForm(emptyForm);
    };

    const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        setSaving(true);
        try {
            const payload = {
                platform: 'FACEBOOK_PAGE',
                ...form,
                pageAccessToken: form.pageAccessToken.trim() || undefined,
                pageName: form.pageName.trim() || undefined,
                notes: form.notes.trim() || undefined,
                metaUserAccessToken: form.metaUserAccessToken.trim() || undefined,
                metaUserTokenExpiresAt: form.metaUserTokenExpiresAt || undefined,
            };

            const response = await fetch(
                editingId ? `/api/admin/social-accounts/${editingId}` : '/api/admin/social-accounts',
                {
                    method: editingId ? 'PATCH' : 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload),
                }
            );

            if (!response.ok) {
                throw new Error('Failed to save account');
            }

            await loadAccounts();
            resetForm();
        } catch (error) {
            console.error('Error saving social account:', error);
        } finally {
            setSaving(false);
        }
    };

    const handleEdit = (account: SocialAccountItem) => {
        setEditingId(account.id);
        setForm({
            label: account.label,
            externalId: account.externalId,
            pageAccessToken: '',
            pageName: account.pageName || '',
            notes: account.notes || '',
            isActive: account.isActive,
            tokenSource: account.tokenSource,
            metaUserAccessToken: '',
            metaUserTokenExpiresAt: account.metaUserTokenExpiresAt
                ? new Date(account.metaUserTokenExpiresAt).toISOString().slice(0, 16)
                : '',
        });
    };

    const handleDelete = async (id: string) => {
        if (!confirm('Delete this social account?')) return;
        try {
            await fetch(`/api/admin/social-accounts/${id}`, { method: 'DELETE' });
            await loadAccounts();
            if (editingId === id) {
                resetForm();
            }
        } catch (error) {
            console.error('Error deleting social account:', error);
        }
    };

    const handleImportJson = async () => {
        setImportSaving(true);
        setImportMessage(null);
        setImportError(null);

        try {
            const response = await fetch('/api/admin/social-accounts/import', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    payload: importJson,
                }),
            });
            const payload = await response.json().catch(() => null);

            if (!response.ok) {
                throw new Error(payload?.error || 'Failed to import JSON payload');
            }

            const results = payload?.results || {};
            setImportMessage(
                `Imported ${results.imported || 0} pages${results.updated ? `, updated ${results.updated}` : ''}${results.skipped ? `, skipped ${results.skipped}` : ''}.`
            );
            setImportJson('');
            await loadAccounts();
        } catch (error) {
            setImportError(error instanceof Error ? error.message : 'Failed to import JSON payload');
        } finally {
            setImportSaving(false);
        }
    };

    return (
        <div className="space-y-6">
            <div>
                <h1 className="text-2xl font-bold">Facebook Page Connections</h1>
                <p className="text-sm text-gray-500">
                    Add multiple Facebook Pages, then target them from the publish queue.
                </p>
            </div>

            <div className="card">
                <div className="card-body flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                    <div>
                        <h2 className="font-semibold">Connect Facebook Pages</h2>
                        <p className="text-sm text-gray-500">
                            Admins can connect Pages they manage. Facebook-only mode is enabled right now.
                        </p>
                        {metaMessage && <p className="mt-2 text-sm text-green-700">{metaMessage}</p>}
                        {metaError && <p className="mt-2 text-sm text-red-600">{metaError}</p>}
                    </div>
                    <a href="/api/meta/connect" className="btn btn-primary">
                        Connect Meta Account
                    </a>
                </div>
            </div>

            <div className="card">
                <div className="card-body space-y-4">
                    <div>
                        <h2 className="font-semibold">Import Page JSON</h2>
                        <p className="text-sm text-gray-500">
                            Paste the JSON returned by Meta Graph API Explorer or your own page export. You can also include top-level
                            <code className="mx-1">tokenSource</code>,
                            <code className="mx-1">metaUserAccessToken</code>, and
                            <code className="mx-1">metaUserTokenExpiresAt</code>
                            fields so imported pages inherit the same parent token health settings.
                        </p>
                    </div>
                    <textarea
                        className="form-input min-h-[180px] font-mono text-sm"
                        value={importJson}
                        onChange={(e) => setImportJson(e.target.value)}
                        placeholder={`{\n  "data": [\n    {\n      "id": "123",\n      "name": "TDP Hyderabad",\n      "access_token": "EAAB..."\n    }\n  ]\n}`}
                    />
                    {importMessage && <p className="text-sm text-green-700">{importMessage}</p>}
                    {importError && <p className="text-sm text-red-600">{importError}</p>}
                    <div className="flex flex-wrap gap-3">
                        <button type="button" className="btn btn-primary" onClick={handleImportJson} disabled={importSaving}>
                            {importSaving ? 'Importing...' : 'Import Pages from JSON'}
                        </button>
                        <button type="button" className="btn btn-outline" onClick={() => setImportJson('')}>
                            Clear JSON
                        </button>
                    </div>
                </div>
            </div>

            <div className="card">
                <div className="card-body">
                    <div className="mb-4">
                        <h2 className="font-semibold">Manual account entry</h2>
                        <p className="text-sm text-gray-500">
                            Use this for manual page-token connections or to store a long-lived OAuth/system-user parent token for hourly health checks.
                        </p>
                    </div>
                    <form onSubmit={handleSubmit} className="grid gap-4 md:grid-cols-2">
                        <div>
                            <label className="form-label">Platform</label>
                            <input className="form-input" value="Facebook Page" disabled />
                        </div>

                        <div>
                            <label className="form-label">Token source</label>
                            <select
                                className="form-input"
                                value={form.tokenSource}
                                onChange={(e) =>
                                    setForm((prev) => ({ ...prev, tokenSource: e.target.value as TokenSource }))
                                }
                            >
                                <option value="MANUAL">Manual page token only</option>
                                <option value="OAUTH">OAuth long-lived user token</option>
                                <option value="SYSTEM_USER">Business system user token</option>
                            </select>
                        </div>

                        <div>
                            <label className="form-label">Label</label>
                            <input
                                className="form-input"
                                value={form.label}
                                onChange={(e) => setForm((prev) => ({ ...prev, label: e.target.value }))}
                                placeholder="Official Visakhapatnam Page"
                            />
                        </div>

                        <div>
                            <label className="form-label">External ID</label>
                            <input
                                className="form-input"
                                value={form.externalId}
                                onChange={(e) => setForm((prev) => ({ ...prev, externalId: e.target.value }))}
                                placeholder="Facebook Page ID"
                            />
                        </div>

                        <div>
                            <label className="form-label">Access Token</label>
                            <input
                                className="form-input"
                                type="password"
                                value={form.pageAccessToken}
                                onChange={(e) => setForm((prev) => ({ ...prev, pageAccessToken: e.target.value }))}
                                placeholder={editingId ? 'Paste a new page token to replace the stored one' : 'Page access token'}
                            />
                        </div>

                        <div>
                            <label className="form-label">Page Name</label>
                            <input
                                className="form-input"
                                value={form.pageName}
                                onChange={(e) => setForm((prev) => ({ ...prev, pageName: e.target.value }))}
                                placeholder="TDP Visakhapatnam"
                            />
                        </div>

                        <div>
                            <label className="form-label">Parent Meta token</label>
                            <input
                                className="form-input"
                                type="password"
                                value={form.metaUserAccessToken}
                                onChange={(e) =>
                                    setForm((prev) => ({ ...prev, metaUserAccessToken: e.target.value }))
                                }
                                placeholder={
                                    editingId
                                        ? 'Stored securely. Paste a new parent token only if you want to replace it'
                                        : 'Long-lived OAuth or system-user token'
                                }
                            />
                        </div>

                        <div>
                            <label className="form-label">Parent token expiry</label>
                            <input
                                className="form-input"
                                type="datetime-local"
                                value={form.metaUserTokenExpiresAt}
                                onChange={(e) =>
                                    setForm((prev) => ({ ...prev, metaUserTokenExpiresAt: e.target.value }))
                                }
                            />
                        </div>

                        <div className="md:col-span-2">
                            <label className="form-label">Notes</label>
                            <textarea
                                className="form-input min-h-[96px]"
                                value={form.notes}
                                onChange={(e) => setForm((prev) => ({ ...prev, notes: e.target.value }))}
                                placeholder="Where this account is used, special instructions, token expiry, etc."
                            />
                        </div>

                        <div className="flex items-center gap-2 md:col-span-2">
                            <input
                                id="social-is-active"
                                type="checkbox"
                                checked={form.isActive}
                                onChange={(e) => setForm((prev) => ({ ...prev, isActive: e.target.checked }))}
                            />
                            <label htmlFor="social-is-active" className="text-sm">
                                Active for publishing
                            </label>
                        </div>

                        <div className="flex gap-3 md:col-span-2">
                            <button type="submit" className="btn btn-primary" disabled={saving}>
                                {saving ? 'Saving...' : editingId ? 'Update Account' : 'Add Account'}
                            </button>
                            {editingId && (
                                <button type="button" onClick={resetForm} className="btn btn-outline">
                                    Cancel
                                </button>
                            )}
                        </div>
                    </form>
                </div>
            </div>

            {loading ? (
                <div className="text-center py-8">Loading...</div>
            ) : items.length > 0 ? (
                <div className="grid gap-4">
                    {items.map((account) => (
                        <div key={account.id} className="card">
                            <div className="card-body flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                                <div>
                                    <div className="flex flex-wrap items-center gap-2 mb-1">
                                        <h3 className="font-semibold">{account.label}</h3>
                                        <span className={`badge ${account.isActive ? 'badge-success' : 'badge-warning'}`}>
                                            {account.isActive ? 'Active' : 'Inactive'}
                                        </span>
                                        <span className="badge badge-outline">{account.platform}</span>
                                        <span className="badge badge-outline">{formatTokenSource(account.tokenSource)}</span>
                                        <span className={`badge ${getTokenStatusBadgeClass(account)}`}>
                                            {getTokenStatusLabel(account)}
                                        </span>
                                    </div>
                                    <p className="text-sm text-gray-500">External ID: {account.externalId}</p>
                                    {account.pageName && <p className="text-sm text-gray-500">Page Name: {account.pageName}</p>}
                                    <p className="text-sm text-gray-500">
                                        Updated {formatDistanceToNow(new Date(account.updatedAt), { addSuffix: true })}
                                    </p>
                                    <p className="text-sm text-gray-500">
                                        Page token: {account.hasPageAccessToken ? 'Stored' : 'Missing'} • Parent token:{' '}
                                        {account.hasMetaUserAccessToken ? 'Stored securely' : 'Not stored'}
                                    </p>
                                    {account.metaUserTokenExpiresAt && (
                                        <p className="text-sm text-gray-500">
                                            Parent token expires{' '}
                                            {formatDistanceToNow(new Date(account.metaUserTokenExpiresAt), {
                                                addSuffix: true,
                                            })}
                                        </p>
                                    )}
                                    {account.metaTokenLastCheckedAt && (
                                        <p className="text-sm text-gray-500">
                                            Health checked{' '}
                                            {formatDistanceToNow(new Date(account.metaTokenLastCheckedAt), {
                                                addSuffix: true,
                                            })}
                                        </p>
                                    )}
                                    {account.metaPageTokenLastSyncedAt && (
                                        <p className="text-sm text-gray-500">
                                            Page token synced{' '}
                                            {formatDistanceToNow(new Date(account.metaPageTokenLastSyncedAt), {
                                                addSuffix: true,
                                            })}
                                        </p>
                                    )}
                                    {account.metaTokenLastError && (
                                        <p className="mt-2 text-sm text-red-600 whitespace-pre-line">
                                            {account.metaTokenLastError}
                                        </p>
                                    )}
                                    {account.notes && <p className="text-sm text-gray-700 mt-2 whitespace-pre-line">{account.notes}</p>}
                                </div>

                                <div className="flex flex-wrap gap-2">
                                    <button onClick={() => handleEdit(account)} className="btn btn-sm btn-primary">
                                        Edit
                                    </button>
                                    <button onClick={() => handleDelete(account.id)} className="btn btn-sm btn-outline">
                                        Delete
                                    </button>
                                </div>
                            </div>
                        </div>
                    ))}
                </div>
            ) : (
                <div className="empty-state">
                    <h3 className="empty-state-title">No social accounts connected</h3>
                    <p className="text-gray-500">Add Facebook Pages to start publishing.</p>
                </div>
            )}
        </div>
    );
}
