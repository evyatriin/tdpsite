'use client';

import { useCallback, useEffect, useState } from 'react';
import { formatDistanceToNow } from 'date-fns';

type SubmissionStatus = 'RECEIVED' | 'TRIAGED' | 'APPROVED' | 'SCHEDULED' | 'REJECTED' | 'RENDERING' | 'READY' | 'PUBLISHING' | 'PUBLISHED' | 'FAILED';
type Platform = 'FACEBOOK_PAGE' | 'INSTAGRAM_BUSINESS';
type ComposerKind = 'TEXT' | 'IMAGE' | 'VIDEO';
type SubmissionActionState = {
    type: 'publish' | 'schedule' | 'reject' | 'delete' | 'pause' | 'retry';
    status: 'running' | 'success' | 'error';
    message: string;
};

interface SubmissionItem {
    id: string;
    source: string;
    title: string;
    body: string;
    state?: string | null;
    district: string;
    constituency?: string | null;
    status: SubmissionStatus;
    priority: number;
    createdAt: string;
    assets?: Array<{ id: string; kind: string; format: string; url: string }>;
    metadata?: {
        telegram?: {
            attachments?: Array<{
                kind: string;
                fileName: string;
                storageUrl: string;
                mimeType: string;
                width?: number;
                height?: number;
                durationSeconds?: number;
            }>;
        };
        safetyWarnings?: string[];
        safetyAccountPlan?: Array<{
            accountId: string;
            label: string;
            platform: string;
            scheduledFor: string;
        }>;
        publishPausedAt?: string | null;
    } | null;
    publishJobs?: Array<{
        id: string;
        platform: string;
        format: string;
        status: string;
        attempts?: number;
        maxRetries?: number;
        remoteUrl?: string | null;
        scheduledFor?: string | null;
        nextAttemptAt?: string | null;
        lastError?: string | null;
        publishedAt?: string | null;
        socialAccount?: {
            id: string;
            label: string;
            pageName?: string | null;
            platform: string;
        } | null;
    }>;
    createdBy?: { id: string; name: string; role: string } | null;
}

interface SocialAccountItem {
    id: string;
    platform: Platform;
    label: string;
    externalId: string;
    isActive: boolean;
}

function toDateTimeLocalValue(date: Date) {
    const pad = (value: number) => String(value).padStart(2, '0');
    return [
        date.getFullYear(),
        '-',
        pad(date.getMonth() + 1),
        '-',
        pad(date.getDate()),
        'T',
        pad(date.getHours()),
        ':',
        pad(date.getMinutes()),
    ].join('');
}

function getJobCounts(jobs: SubmissionItem['publishJobs'] | undefined) {
    const summary = {
        total: 0,
        queued: 0,
        scheduled: 0,
        ready: 0,
        retrying: 0,
        publishing: 0,
        published: 0,
        failed: 0,
        skipped: 0,
    };

    for (const job of jobs || []) {
        summary.total += 1;
        if (job.status === 'PUBLISHED') summary.published += 1;
        else if (job.status === 'FAILED') summary.failed += 1;
        else if (job.status === 'SKIPPED') summary.skipped += 1;
        else if (job.status === 'RETRYING') summary.retrying += 1;
        else if (job.status === 'PUBLISHING') summary.publishing += 1;
        else if (job.status === 'SCHEDULED') summary.scheduled += 1;
        else if (job.status === 'READY') summary.ready += 1;
        else summary.queued += 1;
    }

    const completed = summary.published + summary.failed + summary.skipped;
    const progress = summary.total ? Math.round((completed / summary.total) * 100) : 0;

    return {
        ...summary,
        completed,
        progress,
    };
}

const emptyCreateForm = {
    title: '',
    body: '',
    state: 'Telangana',
    district: '',
    constituency: '',
    kind: 'TEXT' as ComposerKind,
};

export default function AdminSubmissionsPage() {
    const [items, setItems] = useState<SubmissionItem[]>([]);
    const [accounts, setAccounts] = useState<SocialAccountItem[]>([]);
    const [loading, setLoading] = useState(true);
    const [accountsLoading, setAccountsLoading] = useState(true);
    const [statusFilter, setStatusFilter] = useState<string>('');
    const [scheduleFor, setScheduleFor] = useState(toDateTimeLocalValue(new Date(Date.now() + 15 * 60 * 1000)));
    const [selectedAccountIds, setSelectedAccountIds] = useState<string[]>([]);
    const [createForm, setCreateForm] = useState(emptyCreateForm);
    const [createMediaFile, setCreateMediaFile] = useState<File | null>(null);
    const [editingSubmissionId, setEditingSubmissionId] = useState<string | null>(null);
    const [createSaving, setCreateSaving] = useState(false);
    const [createMessage, setCreateMessage] = useState<string | null>(null);
    const [createError, setCreateError] = useState<string | null>(null);
    const [actionState, setActionState] = useState<Record<string, SubmissionActionState>>({});

    const loadSubmissions = useCallback(async () => {
        setLoading(true);
        try {
            const query = new URLSearchParams();
            if (statusFilter) query.set('status', statusFilter);
            query.set('limit', '50');

            const response = await fetch(`/api/submissions?${query.toString()}`);
            const data = await response.json();
            setItems(data.items || []);
        } catch (error) {
            console.error('Error fetching submissions:', error);
        } finally {
            setLoading(false);
        }
    }, [statusFilter]);

    const loadAccounts = useCallback(async () => {
        setAccountsLoading(true);
        try {
            const response = await fetch('/api/admin/social-accounts');
            const data = await response.json();
            const itemsData = (data.items || []) as SocialAccountItem[];
            setAccounts(itemsData);
            setSelectedAccountIds((current) =>
                current.length ? current : itemsData.filter((account) => account.isActive).map((account) => account.id)
            );
        } catch (error) {
            console.error('Error fetching social accounts:', error);
        } finally {
            setAccountsLoading(false);
        }
    }, []);

    useEffect(() => {
        loadSubmissions();
    }, [loadSubmissions]);

    useEffect(() => {
        loadAccounts();
    }, [loadAccounts]);

    const setSubmissionAction = (submissionId: string, state: SubmissionActionState | null) => {
        setActionState((current) => {
            if (!state) {
                const rest = { ...current };
                delete rest[submissionId];
                return rest;
            }
            return { ...current, [submissionId]: state };
        });
    };

    const runSubmission = async (submissionId: string, scheduled: boolean) => {
        setCreateError(null);
        setSubmissionAction(submissionId, {
            type: scheduled ? 'schedule' : 'publish',
            status: 'running',
            message: scheduled
                ? 'Queueing this post and applying safety checks...'
                : 'Publishing started. Preparing media/text and contacting Meta...',
        });

        try {
            const response = await fetch(
                `/api/submissions/${submissionId}/${scheduled ? 'schedule' : 'process'}`,
                {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    scheduledFor: scheduled ? scheduleFor : null,
                    targetAccountIds: selectedAccountIds,
                }),
                }
            );

            if (!response.ok) {
                const payload = await response.json().catch(() => null);
                throw new Error(payload?.error || 'Failed to process submission');
            }

            setSubmissionAction(submissionId, {
                type: scheduled ? 'schedule' : 'publish',
                status: 'success',
                message: scheduled ? 'Post queued successfully.' : 'Publish request completed.',
            });
            await loadSubmissions();
            return true;
        } catch (error) {
            console.error('Error processing submission:', error);
            const message = error instanceof Error ? error.message : 'Failed to process submission';
            setSubmissionAction(submissionId, {
                type: scheduled ? 'schedule' : 'publish',
                status: 'error',
                message,
            });
            setCreateError(message);
            return false;
        }
    };

    const retryFailedPages = async (submissionId: string) => {
        setCreateError(null);
        setSubmissionAction(submissionId, {
            type: 'retry',
            status: 'running',
            message: 'Retrying only the failed page deliveries and keeping successful pages untouched...',
        });

        try {
            const response = await fetch(`/api/submissions/${submissionId}/retry-failed`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    targetAccountIds: selectedAccountIds,
                }),
            });

            if (!response.ok) {
                const payload = await response.json().catch(() => null);
                throw new Error(payload?.error || 'Failed to retry failed pages');
            }

            setSubmissionAction(submissionId, {
                type: 'retry',
                status: 'success',
                message: 'Failed page deliveries have been re-queued.',
            });
            await loadSubmissions();
        } catch (error) {
            console.error('Error retrying failed pages:', error);
            const message = error instanceof Error ? error.message : 'Failed to retry failed pages';
            setSubmissionAction(submissionId, {
                type: 'retry',
                status: 'error',
                message,
            });
            setCreateError(message);
        }
    };

    const createAdminSubmission = async (publishNow = false) => {
        setCreateSaving(true);
        setCreateError(null);
        setCreateMessage(null);

        try {
            const isEditing = Boolean(editingSubmissionId);
            const endpoint = isEditing ? `/api/submissions/${editingSubmissionId}` : '/api/submissions';
            const method = isEditing ? 'PATCH' : 'POST';

            if (!isEditing && createForm.kind !== 'TEXT' && !createMediaFile) {
                throw new Error('Please attach an image or video file before creating this post.');
            }

            let response: Response;

            if (isEditing) {
                response = await fetch(endpoint, {
                    method,
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        title: createForm.title.trim(),
                        body: createForm.body.trim(),
                        state: createForm.state.trim() || 'Telangana',
                        district: createForm.district.trim(),
                        constituency: createForm.constituency.trim() || undefined,
                        language: 'te',
                    }),
                });
            } else {
                const formData = new FormData();
                formData.set('source', 'admin');
                formData.set('title', createForm.title.trim());
                formData.set('body', createForm.body.trim());
                formData.set('state', createForm.state.trim() || 'Telangana');
                formData.set('district', createForm.district.trim());
                if (createForm.constituency.trim()) {
                    formData.set('constituency', createForm.constituency.trim());
                }
                formData.set('language', 'te');
                formData.set('metadata', JSON.stringify({ composerKind: createForm.kind }));
                formData.set('priority', '0');

                if (createForm.kind !== 'TEXT' && createMediaFile) {
                    formData.set('mediaKind', createForm.kind === 'VIDEO' ? 'video' : 'image');
                    formData.set('media', createMediaFile);
                }

                response = await fetch(endpoint, {
                    method,
                    body: formData,
                });
            }

            const payload = await response.json().catch(() => null);

            if (!response.ok || !payload?.submission?.id) {
                throw new Error(payload?.error || (isEditing ? 'Failed to update admin post' : 'Failed to create admin post'));
            }

            if (publishNow) {
                const published = await runSubmission(payload.submission.id, false);
                if (!published) return;
                setCreateMessage(isEditing ? 'Post updated and sent to publishing.' : 'Post created and sent to publishing.');
            } else {
                setCreateMessage(isEditing ? 'Post updated. Review it below, then publish or queue it.' : 'Post created. Review it below, then publish or queue it.');
            }

            resetComposer();
            await loadSubmissions();
        } catch (error) {
            console.error('Error creating admin post:', error);
            setCreateError(error instanceof Error ? error.message : 'Failed to create admin post');
        } finally {
            setCreateSaving(false);
        }
    };

    const rejectSubmission = async (submissionId: string) => {
        setSubmissionAction(submissionId, {
            type: 'reject',
            status: 'running',
            message: 'Rejecting submission...',
        });

        try {
            const response = await fetch(`/api/submissions/${submissionId}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ status: 'REJECTED' }),
            });
            if (!response.ok) {
                const payload = await response.json().catch(() => null);
                throw new Error(payload?.error || 'Failed to reject submission');
            }
            setSubmissionAction(submissionId, {
                type: 'reject',
                status: 'success',
                message: 'Submission rejected.',
            });
            await loadSubmissions();
        } catch (error) {
            console.error('Error rejecting submission:', error);
            setSubmissionAction(submissionId, {
                type: 'reject',
                status: 'error',
                message: error instanceof Error ? error.message : 'Failed to reject submission',
            });
        }
    };

    const deleteSubmission = async (submissionId: string) => {
        if (!confirm('Delete this submission permanently? This will remove queued jobs and stored media.')) return;

        setSubmissionAction(submissionId, {
            type: 'delete',
            status: 'running',
            message: 'Deleting submission...',
        });

        try {
            const response = await fetch(`/api/submissions/${submissionId}`, {
                method: 'DELETE',
            });
            if (!response.ok) {
                const payload = await response.json().catch(() => null);
                throw new Error(payload?.error || 'Failed to delete submission');
            }
            setSubmissionAction(submissionId, null);
            await loadSubmissions();
            if (editingSubmissionId === submissionId) {
                resetComposer();
            }
        } catch (error) {
            console.error('Error deleting submission:', error);
            setSubmissionAction(submissionId, {
                type: 'delete',
                status: 'error',
                message: error instanceof Error ? error.message : 'Failed to delete submission',
            });
        }
    };

    const setPublishingPaused = async (submissionId: string, paused: boolean) => {
        setSubmissionAction(submissionId, {
            type: 'pause',
            status: 'running',
            message: paused ? 'Pausing remaining queued page jobs...' : 'Resuming remaining queued page jobs...',
        });

        try {
            const response = await fetch(`/api/submissions/${submissionId}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    publishPausedAt: paused ? new Date().toISOString() : null,
                }),
            });

            if (!response.ok) {
                const payload = await response.json().catch(() => null);
                throw new Error(payload?.error || 'Failed to update pause state');
            }

            setSubmissionAction(submissionId, {
                type: 'pause',
                status: 'success',
                message: paused ? 'Publishing paused.' : 'Publishing resumed.',
            });
            await loadSubmissions();
        } catch (error) {
            console.error('Error updating publishing pause state:', error);
            setSubmissionAction(submissionId, {
                type: 'pause',
                status: 'error',
                message: error instanceof Error ? error.message : 'Failed to update pause state',
            });
        }
    };

    const toggleAccount = (accountId: string) => {
        setSelectedAccountIds((current) =>
            current.includes(accountId)
                ? current.filter((id) => id !== accountId)
                : [...current, accountId]
        );
    };

    const telegramAttachments = (item: SubmissionItem) => item.metadata?.telegram?.attachments || [];
    const getSubmissionKind = (item: SubmissionItem): ComposerKind => {
        const firstAsset = item.assets?.[0];
        const firstAttachment = telegramAttachments(item)[0];
        const mediaType = firstAsset?.kind || firstAttachment?.kind || '';

        if (mediaType === 'VIDEO' || mediaType === 'video' || firstAttachment?.mimeType?.startsWith('video/')) {
            return 'VIDEO';
        }

        if (mediaType === 'POSTER' || mediaType === 'photo' || firstAttachment?.mimeType?.startsWith('image/')) {
            return 'IMAGE';
        }

        return 'TEXT';
    };
    const activeAccounts = accounts.filter(
        (account) => account.isActive && account.platform === 'FACEBOOK_PAGE'
    );

    const resetComposer = () => {
        setEditingSubmissionId(null);
        setCreateForm(emptyCreateForm);
        setCreateMediaFile(null);
    };

    const startEditingSubmission = (item: SubmissionItem) => {
        setEditingSubmissionId(item.id);
        setCreateForm({
            title: item.title,
            body: item.body,
            state: item.state || 'Telangana',
            district: item.district,
            constituency: item.constituency || '',
            kind: getSubmissionKind(item),
        });
        setCreateMediaFile(null);
        window.scrollTo({ top: 0, behavior: 'smooth' });
    };

    return (
        <div>
            <div className="flex items-center justify-between gap-4 mb-6">
                <div>
                    <h1 className="text-2xl font-bold">District Submission Queue</h1>
                    <p className="text-sm text-gray-500">Review text from districts, then publish to Facebook Pages.</p>
                </div>
                <button onClick={loadSubmissions} className="btn btn-outline">
                    Refresh
                </button>
            </div>

            <div className="card mb-6">
                <div className="card-body space-y-4">
                    <div className="flex flex-wrap items-center gap-3">
                        <label className="text-sm font-medium">Filter</label>
                        <select
                            className="filter-select"
                            value={statusFilter}
                            onChange={(e) => setStatusFilter(e.target.value)}
                        >
                            <option value="">All statuses</option>
                            <option value="RECEIVED">Received</option>
                            <option value="TRIAGED">Triaged</option>
                            <option value="APPROVED">Approved</option>
                            <option value="SCHEDULED">Scheduled</option>
                            <option value="READY">Ready</option>
                            <option value="PUBLISHED">Published</option>
                            <option value="FAILED">Failed</option>
                            <option value="REJECTED">Rejected</option>
                        </select>
                    </div>

                    <div className="grid gap-4 lg:grid-cols-[1.1fr_0.9fr]">
                        <div>
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <label className="form-label mb-0">Publish targets</label>
                                <div className="flex flex-wrap items-center gap-2 text-xs">
                                    <span className="text-gray-500">
                                        {selectedAccountIds.length} of {activeAccounts.length} Facebook pages selected
                                    </span>
                                    <button
                                        type="button"
                                        className="btn btn-ghost btn-sm"
                                        onClick={() => setSelectedAccountIds(activeAccounts.map((account) => account.id))}
                                        disabled={!activeAccounts.length}
                                    >
                                        Select all active
                                    </button>
                                    <button
                                        type="button"
                                        className="btn btn-ghost btn-sm"
                                        onClick={() => setSelectedAccountIds([])}
                                    >
                                        Clear
                                    </button>
                                </div>
                            </div>
                            {accountsLoading ? (
                                <div className="text-sm text-gray-500">Loading connected accounts...</div>
                            ) : accounts.length > 0 ? (
                                <div className="flex flex-wrap gap-2 mt-2">
                                    {accounts.map((account) => (
                                        <label
                                            key={account.id}
                                            className={`flex items-center gap-2 rounded-full border px-3 py-2 text-sm ${
                                                selectedAccountIds.includes(account.id)
                                                    ? 'border-primary bg-primary/10'
                                                    : 'border-gray-200 bg-white'
                                            }`}
                                        >
                                            <input
                                                type="checkbox"
                                                checked={selectedAccountIds.includes(account.id)}
                                                onChange={() => toggleAccount(account.id)}
                                                disabled={!account.isActive}
                                            />
                                            <span>{account.label}</span>
                                            <span className="text-xs text-gray-500">{account.platform}</span>
                                            {!account.isActive && <span className="text-xs text-red-500">inactive</span>}
                                        </label>
                                    ))}
                                </div>
                            ) : (
                                    <p className="text-sm text-gray-500">
                                        No Facebook Pages connected yet. Add them in Meta Accounts first.
                                    </p>
                            )}
                            <p className="mt-3 text-xs text-gray-500">
                                Safety wall: multi-page posts are staggered, duplicate captions are blocked, each page has cooldown and 24-hour volume limits, and if you select more than 12 pages the rest are saved for later batches automatically.
                            </p>
                        </div>

                        <div>
                            <label className="form-label">Queue time</label>
                            <input
                                className="form-input"
                                type="datetime-local"
                                value={scheduleFor}
                                onChange={(e) => setScheduleFor(e.target.value)}
                            />
                            <p className="mt-2 text-xs text-gray-500">
                                Leave as-is to queue later, or click Publish Now to send immediately.
                            </p>
                        </div>
                    </div>
                </div>
            </div>

            <div className="card mb-6">
                <div className="card-body">
                    <div className="mb-4">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <h2 className="font-semibold">
                                {editingSubmissionId ? 'Update admin post' : 'Create admin post'}
                            </h2>
                            {editingSubmissionId && (
                                <button type="button" className="btn btn-ghost btn-sm" onClick={resetComposer}>
                                    Cancel edit
                                </button>
                            )}
                        </div>
                        <p className="text-sm text-gray-500">
                            Draft a text, image, or video post, then update it or publish it to the selected Facebook Pages.
                        </p>
                    </div>

                    {createMessage && <p className="mb-3 text-sm text-green-700">{createMessage}</p>}
                    {createError && <p className="mb-3 text-sm text-red-600">{createError}</p>}

                    <form
                        className="grid gap-4 md:grid-cols-2"
                        onSubmit={(event) => {
                            event.preventDefault();
                            createAdminSubmission(false);
                        }}
                    >
                        <div>
                            <label className="form-label">Title</label>
                            <input
                                className="form-input"
                                value={createForm.title}
                                onChange={(event) => setCreateForm((prev) => ({ ...prev, title: event.target.value }))}
                                placeholder="Short internal title"
                                required
                            />
                        </div>

                        <div>
                            <label className="form-label">District</label>
                            <input
                                className="form-input"
                                value={createForm.district}
                                onChange={(event) => setCreateForm((prev) => ({ ...prev, district: event.target.value }))}
                                placeholder="Hyderabad, Warangal, Nizamabad..."
                                required
                            />
                        </div>

                        <div>
                            <label className="form-label">State</label>
                            <input
                                className="form-input"
                                value={createForm.state}
                                onChange={(event) => setCreateForm((prev) => ({ ...prev, state: event.target.value }))}
                            />
                        </div>

                        <div>
                            <label className="form-label">Constituency</label>
                            <input
                                className="form-input"
                                value={createForm.constituency}
                                onChange={(event) => setCreateForm((prev) => ({ ...prev, constituency: event.target.value }))}
                                placeholder="Optional"
                            />
                        </div>

                        <div>
                            <label className="form-label">Content type</label>
                            <select
                                className="form-input"
                                value={createForm.kind}
                                onChange={(event) => {
                                    const kind = event.target.value as ComposerKind;
                                    setCreateForm((prev) => ({ ...prev, kind }));
                                    setCreateMediaFile(null);
                                }}
                            >
                                <option value="TEXT">Text only</option>
                                <option value="IMAGE">Image post</option>
                                <option value="VIDEO">Video post</option>
                            </select>
                        </div>

                        {createForm.kind !== 'TEXT' && (
                            <div>
                                <label className="form-label">
                                    {createForm.kind === 'VIDEO' ? 'Video file' : 'Image file'}
                                </label>
                                <input
                                    className="form-input"
                                    type="file"
                                    accept={createForm.kind === 'VIDEO' ? 'video/*' : 'image/*'}
                                    onChange={(event) => setCreateMediaFile(event.target.files?.[0] || null)}
                                />
                                <p className="mt-2 text-xs text-gray-500">
                                    The file is stored with the submission and reused when the post is published.
                                </p>
                                {createMediaFile && (
                                    <p className="mt-1 text-xs text-green-700">
                                        Selected file: {createMediaFile.name}
                                    </p>
                                )}
                                {editingSubmissionId && (
                                    <p className="mt-1 text-xs text-amber-700">
                                        Editing updates text and location fields. To replace the media, create a new draft.
                                    </p>
                                )}
                            </div>
                        )}

                        <div className="md:col-span-2">
                            <label className="form-label">Post text</label>
                            <textarea
                                className="form-input min-h-[140px]"
                                value={createForm.body}
                                onChange={(event) => setCreateForm((prev) => ({ ...prev, body: event.target.value }))}
                                placeholder="Write the Facebook post caption/content here"
                                required
                            />
                        </div>

                        <div className="flex flex-wrap gap-3 md:col-span-2">
                            <button type="submit" className="btn btn-outline" disabled={createSaving}>
                                {createSaving ? 'Saving...' : editingSubmissionId ? 'Update Draft' : 'Create in Queue'}
                            </button>
                            <button
                                type="button"
                                className="btn btn-primary"
                                disabled={createSaving || selectedAccountIds.length === 0}
                                onClick={(event) => {
                                    const form = event.currentTarget.form;
                                    if (form?.reportValidity()) {
                                        createAdminSubmission(true);
                                    }
                                }}
                            >
                                {createSaving
                                    ? 'Publishing...'
                                    : editingSubmissionId
                                        ? 'Update & Publish Now'
                                        : 'Create & Publish Now'}
                            </button>
                        </div>
                    </form>
                </div>
            </div>

            {loading ? (
                <div className="text-center py-10">Loading...</div>
            ) : items.length > 0 ? (
                <div className="grid gap-4">
                    {items.map((item) => (
                        <div key={item.id} className="card">
                            <div className="card-body">
                                {(() => {
                                    const currentAction = actionState[item.id];
                                    const actionRunning = currentAction?.status === 'running';
                                    const counts = getJobCounts(item.publishJobs);
                                    const pausedAt = item.metadata?.publishPausedAt;
                                    const publishStateLabel = pausedAt
                                        ? 'Paused'
                                        : counts.total === 0
                                            ? 'Queued'
                                            : counts.completed === counts.total
                                                ? counts.failed > 0 && counts.published > 0
                                                    ? 'Completed with failures'
                                                    : counts.failed > 0
                                                        ? 'Failed'
                                                        : 'Completed'
                                                : counts.published > 0 || counts.failed > 0
                                                    ? 'In progress'
                                                    : 'Queued';

                                    return (
                                        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                                            <div className="flex-1">
                                                <div className="flex flex-wrap items-center gap-2 mb-2">
                                                    <h3 className="font-semibold text-lg">{item.title}</h3>
                                                    <span className={`badge ${item.status === 'PUBLISHED' ? 'badge-success' : item.status === 'FAILED' ? 'badge-error' : item.status === 'APPROVED' ? 'badge-info' : 'badge-warning'}`}>
                                                        {item.status}
                                                    </span>
                                                    <span className={`badge ${pausedAt ? 'badge-warning' : 'badge-outline'}`}>
                                                        {publishStateLabel}
                                                    </span>
                                                </div>
                                                <p className="text-sm text-gray-500 mb-1">
                                                    {item.state ? `${item.state} • ` : ''}
                                                    {item.district}
                                                    {item.constituency ? ` • ${item.constituency}` : ''}
                                                </p>
                                                <p className="text-sm text-gray-500 mb-2">
                                                    Source: {item.source}
                                                    {item.createdBy?.name ? ` • Created by ${item.createdBy.name}` : ''}
                                                    {' • '}
                                                    {formatDistanceToNow(new Date(item.createdAt), { addSuffix: true })}
                                                </p>
                                                <p className="text-sm text-gray-700 whitespace-pre-line line-clamp-4">
                                                    {item.body}
                                                </p>

                                                {item.publishJobs?.length ? (
                                                    <div className="mt-4 rounded-lg border border-gray-200 bg-gray-50 p-3">
                                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                                            <div className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                                                                Page delivery progress
                                                            </div>
                                                            <div className="text-xs text-gray-500">
                                                                {counts.completed}/{counts.total} pages done
                                                            </div>
                                                        </div>
                                                        <div className="mt-2 h-2 overflow-hidden rounded-full bg-gray-200">
                                                            <div
                                                                className="h-full rounded-full bg-primary transition-all"
                                                                style={{ width: `${counts.progress}%` }}
                                                            />
                                                        </div>
                                                        <div className="mt-2 flex flex-wrap gap-2 text-xs text-gray-600">
                                                            <span>Published: {counts.published}</span>
                                                            <span>Failed: {counts.failed}</span>
                                                            <span>Waiting: {counts.queued + counts.scheduled + counts.ready + counts.retrying + counts.publishing}</span>
                                                        </div>
                                                    </div>
                                                ) : null}

                                                <div className="flex flex-wrap gap-2 mt-4">
                                                    {item.assets?.map((asset) => (
                                                        <a key={asset.id} href={asset.url} target="_blank" rel="noreferrer" className="btn btn-sm btn-ghost">
                                                            {asset.kind} {asset.format}
                                                        </a>
                                                    ))}
                                                </div>

                                                {telegramAttachments(item).length > 0 && (
                                                    <div className="mt-4">
                                                        <p className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-2">
                                                            Telegram attachments
                                                        </p>
                                                        <div className="flex flex-wrap gap-2">
                                                            {telegramAttachments(item).map((attachment, index) => (
                                                                <a
                                                                    key={`${attachment.storageUrl}-${index}`}
                                                                    href={attachment.storageUrl}
                                                                    target="_blank"
                                                                    rel="noreferrer"
                                                                    className="btn btn-sm btn-outline"
                                                                >
                                                                    {attachment.kind} {attachment.fileName}
                                                                </a>
                                                            ))}
                                                        </div>
                                                    </div>
                                                )}

                                                {item.publishJobs?.length ? (
                                                    <div className="mt-4 space-y-2">
                                                        {item.publishJobs.map((job) => (
                                                            <div key={job.id} className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs">
                                                                <div className="flex flex-wrap items-center gap-2">
                                                                    <span className="font-semibold">
                                                                        {job.socialAccount?.label || job.socialAccount?.pageName || job.platform}
                                                                    </span>
                                                                    <span className="badge badge-outline">{job.status}</span>
                                                                    <span className="text-gray-500">{job.format}</span>
                                                                </div>
                                                                <div className="mt-1 text-gray-500">
                                                                    {job.remoteUrl ? (
                                                                        <a href={job.remoteUrl} target="_blank" rel="noreferrer" className="text-primary underline">
                                                                            Open published post
                                                                        </a>
                                                                    ) : job.nextAttemptAt ? (
                                                                        <>Next attempt {formatDistanceToNow(new Date(job.nextAttemptAt), { addSuffix: true })}</>
                                                                    ) : job.lastError ? (
                                                                        <span className="text-red-600">{job.lastError}</span>
                                                                    ) : (
                                                                        <span>Waiting for processing</span>
                                                                    )}
                                                                </div>
                                                                {(job.publishedAt || job.attempts || job.maxRetries) && (
                                                                    <div className="mt-1 text-gray-400">
                                                                        {job.publishedAt ? `Published ${formatDistanceToNow(new Date(job.publishedAt), { addSuffix: true })}` : ''}
                                                                        {job.attempts ? `${job.publishedAt ? ' • ' : ''}Attempts ${job.attempts}${job.maxRetries ? `/${job.maxRetries}` : ''}` : ''}
                                                                    </div>
                                                                )}
                                                            </div>
                                                        ))}
                                                    </div>
                                                ) : null}

                                                {item.publishJobs?.some((job) => job.lastError) && (
                                                    <div className="mt-3 space-y-1">
                                                        {item.publishJobs
                                                            .filter((job) => job.lastError)
                                                            .map((job) => (
                                                                <p key={job.id} className="text-xs text-red-600">
                                                                    {job.socialAccount?.label || job.platform} {job.format}: {job.lastError}
                                                                </p>
                                                            ))}
                                                    </div>
                                                )}
                                                {item.metadata?.safetyWarnings?.length ? (
                                                    <div className="mt-3 rounded-lg border border-yellow-200 bg-yellow-50 p-3">
                                                        <p className="text-xs font-semibold uppercase tracking-wide text-yellow-800">
                                                            Publishing safety wall
                                                        </p>
                                                        <ul className="mt-2 list-disc pl-5 text-xs text-yellow-800">
                                                            {item.metadata.safetyWarnings.map((warning, index) => (
                                                                <li key={`${warning}-${index}`}>{warning}</li>
                                                            ))}
                                                        </ul>
                                                    </div>
                                                ) : null}
                                                {item.metadata?.safetyAccountPlan?.length ? (
                                                    <div className="mt-3 flex flex-wrap gap-2">
                                                        {item.metadata.safetyAccountPlan.map((plan) => (
                                                            <span key={`${plan.accountId}-${plan.scheduledFor}`} className="badge badge-outline">
                                                                {plan.label}: {formatDistanceToNow(new Date(plan.scheduledFor), { addSuffix: true })}
                                                            </span>
                                                        ))}
                                                    </div>
                                                ) : null}
                                                {currentAction && (
                                                    <div
                                                        className={`mt-3 rounded-lg border p-3 text-sm ${
                                                            currentAction.status === 'error'
                                                                ? 'border-red-200 bg-red-50 text-red-700'
                                                                : currentAction.status === 'success'
                                                                    ? 'border-green-200 bg-green-50 text-green-700'
                                                                    : 'border-blue-200 bg-blue-50 text-blue-700'
                                                        }`}
                                                    >
                                                        {currentAction.message}
                                                    </div>
                                                )}
                                            </div>

                                            <div className="flex flex-wrap gap-2 lg:justify-end">
                                                <button
                                                    onClick={() => setPublishingPaused(item.id, !pausedAt)}
                                                    className="btn btn-outline btn-sm"
                                                    disabled={actionRunning || counts.total === 0}
                                                >
                                                    {actionRunning && currentAction?.type === 'pause'
                                                        ? 'Updating...'
                                                        : pausedAt
                                                            ? 'Resume'
                                                            : 'Pause'}
                                                </button>
                                                <button
                                                    onClick={() => startEditingSubmission(item)}
                                                    className="btn btn-outline btn-sm"
                                                    disabled={actionRunning || item.status === 'PUBLISHED'}
                                                >
                                                    Edit
                                                </button>
                                                <button
                                                    onClick={() => runSubmission(item.id, false)}
                                                    className="btn btn-primary btn-sm"
                                                    disabled={actionRunning || selectedAccountIds.length === 0}
                                                >
                                                    {actionRunning && currentAction?.type === 'publish' ? 'Publishing...' : 'Approve & Publish'}
                                                </button>
                                                <button
                                                    onClick={() => runSubmission(item.id, true)}
                                                    className="btn btn-outline btn-sm"
                                                    disabled={actionRunning || selectedAccountIds.length === 0}
                                                >
                                                    {actionRunning && currentAction?.type === 'schedule' ? 'Queueing...' : 'Queue Later'}
                                                </button>
                                                <button
                                                    onClick={() => retryFailedPages(item.id)}
                                                    className="btn btn-outline btn-sm"
                                                    disabled={actionRunning || counts.failed === 0}
                                                >
                                                    {actionRunning && currentAction?.type === 'retry' ? 'Retrying...' : 'Retry Failed Pages'}
                                                </button>
                                                <button
                                                    onClick={() => rejectSubmission(item.id)}
                                                    className="btn btn-outline btn-sm"
                                                    disabled={actionRunning}
                                                >
                                                    {actionRunning && currentAction?.type === 'reject' ? 'Rejecting...' : 'Reject'}
                                                </button>
                                                {(item.status === 'FAILED' || item.status === 'REJECTED') && (
                                                    <button
                                                        onClick={() => deleteSubmission(item.id)}
                                                        className="btn btn-outline btn-sm border-red-300 text-red-700 hover:bg-red-50"
                                                        disabled={actionRunning}
                                                    >
                                                        {actionRunning && currentAction?.type === 'delete' ? 'Deleting...' : 'Delete'}
                                                    </button>
                                                )}
                                            </div>
                                        </div>
                                    );
                                })()}
                            </div>
                        </div>
                    ))}
                </div>
            ) : (
                <div className="empty-state">
                    <h3 className="empty-state-title">No submissions found</h3>
                    <p className="text-gray-500">Incoming bot submissions will appear here.</p>
                </div>
            )}
        </div>
    );
}
