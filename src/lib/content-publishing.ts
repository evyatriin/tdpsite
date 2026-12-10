import { existsSync } from 'fs';
import { mkdtemp, readFile, rm, writeFile } from 'fs/promises';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { join } from 'path';
import { tmpdir } from 'os';
import sharp from 'sharp';
import { Prisma } from '@prisma/client';
import prisma from '@/lib/prisma';
import { uploadFile } from '@/lib/storage';

const execFileAsync = promisify(execFile);
const META_GRAPH_API_VERSION = process.env.META_GRAPH_API_VERSION || 'v22.0';
const META_PAGE_ACCESS_TOKEN = process.env.META_PAGE_ACCESS_TOKEN || '';
const META_PAGE_ID = process.env.META_PAGE_ID || '';
const META_INSTAGRAM_BUSINESS_ID = process.env.META_INSTAGRAM_BUSINESS_ID || '';
const NEXT_PUBLIC_APP_URL = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';
const MAX_TARGET_ACCOUNTS_PER_POST = numberFromEnv('PUBLISH_MAX_TARGET_ACCOUNTS', 12);
const ACCOUNT_POST_COOLDOWN_MINUTES = numberFromEnv('PUBLISH_ACCOUNT_COOLDOWN_MINUTES', 20, { allowZero: true });
const MULTI_ACCOUNT_STAGGER_MINUTES = numberFromEnv('PUBLISH_MULTI_ACCOUNT_STAGGER_MINUTES', 3);
const MULTI_ACCOUNT_STAGGER_JITTER_SECONDS = numberFromEnv('PUBLISH_MULTI_ACCOUNT_STAGGER_JITTER_SECONDS', 0);
const FACEBOOK_DAILY_POST_LIMIT = numberFromEnv('PUBLISH_FACEBOOK_DAILY_LIMIT', 24);
const INSTAGRAM_DAILY_POST_LIMIT = numberFromEnv('PUBLISH_INSTAGRAM_DAILY_LIMIT', 10);
const DUPLICATE_LOOKBACK_DAYS = numberFromEnv('PUBLISH_DUPLICATE_LOOKBACK_DAYS', 14);
type PublishJobState = 'QUEUED' | 'SCHEDULED' | 'READY' | 'RETRYING' | 'PUBLISHING' | 'RENDERING' | 'PUBLISHED' | 'FAILED' | 'SKIPPED';

export interface SubmissionPayload {
    id: string;
    source: string;
    title: string;
    body: string;
    state?: string | null;
    district: string;
    constituency?: string | null;
    contactName?: string | null;
    contactMobile?: string | null;
    referenceUrl?: string | null;
    language?: string;
    metadata?: unknown;
    tags?: unknown;
}

export interface RenderedAssetRecord {
    kind: 'POSTER' | 'VIDEO';
    format: string;
    mimeType: string;
    url: string;
    key: string;
    width: number;
    height: number;
    durationSeconds?: number;
}

export interface StoredRenderedAssetRecord {
    id: string;
    kind: 'POSTER' | 'VIDEO';
    format: string;
    mimeType: string;
    url: string;
    key: string;
    width: number | null;
    height: number | null;
    durationSeconds: number | null;
}

export interface PublishableAssetRecord {
    id?: string;
    kind: 'POSTER' | 'VIDEO';
    format: string;
    mimeType: string;
    url: string;
    key: string;
    width?: number | null;
    height?: number | null;
    durationSeconds?: number | null;
}

export interface PublishStepResult {
    platform: 'FACEBOOK_PAGE' | 'INSTAGRAM_BUSINESS';
    format: 'FEED' | 'STORY' | 'REEL';
    status: 'PUBLISHED' | 'READY' | 'FAILED' | 'SKIPPED';
    remotePostId?: string;
    remoteUrl?: string;
    error?: string;
}

export interface MetaAccountRecord {
    id: string;
    platform: 'FACEBOOK_PAGE' | 'INSTAGRAM_BUSINESS';
    label: string;
    externalId: string;
    pageAccessToken?: string | null;
    pageName?: string | null;
    instagramAccountId?: string | null;
    notes?: string | null;
    isActive?: boolean;
}

export interface PublishQueueOptions {
    scheduledFor?: string | Date | null;
    targetAccountIds?: string[];
}

export interface QueueSubmissionResult {
    submissionId: string;
    status: 'READY' | 'SCHEDULED';
    scheduledFor?: string | null;
    accountIds: string[];
    jobsCreated: number;
    safety: PublishSafetySummary;
}

export interface RunDueJobsOptions {
    submissionId?: string;
    limit?: number;
    now?: Date;
}

type LayoutVariant = 'feed' | 'reel';

interface SubmissionAttachmentRecord {
    kind?: string;
    fileName?: string;
    mimeType?: string;
    storageUrl?: string;
    storageKey?: string;
    width?: number;
    height?: number;
    durationSeconds?: number;
}

interface PublishSafetySummary {
    blocked: boolean;
    warnings: string[];
    accountPlan: Array<{
        accountId: string;
        label: string;
        platform: MetaAccountRecord['platform'];
        scheduledFor: string;
    }>;
}

function numberFromEnv(name: string, fallback: number, options: { allowZero?: boolean } = {}) {
    const raw = process.env[name];
    if (raw === undefined || raw.trim() === '') return fallback;
    const value = Number(raw);
    if (!Number.isFinite(value)) return fallback;
    return value > 0 || (options.allowZero && value === 0) ? value : fallback;
}

function isSubmissionPublishingPaused(metadata: unknown) {
    if (!metadata || typeof metadata !== 'object') return false;
    const record = metadata as Record<string, unknown>;
    return Boolean(record.publishPausedAt);
}

function buildPublishJobSummary(jobs: Array<{ status: string }>) {
    const counts = jobs.reduce(
        (acc, job) => {
            acc.total += 1;
            if (job.status === 'PUBLISHED') acc.published += 1;
            else if (job.status === 'FAILED') acc.failed += 1;
            else if (job.status === 'RETRYING') acc.retrying += 1;
            else if (job.status === 'PUBLISHING') acc.publishing += 1;
            else if (job.status === 'SCHEDULED') acc.scheduled += 1;
            else if (job.status === 'SKIPPED') acc.skipped += 1;
            else if (job.status === 'READY') acc.ready += 1;
            else acc.queued += 1;
            return acc;
        },
        {
            total: 0,
            queued: 0,
            scheduled: 0,
            ready: 0,
            retrying: 0,
            publishing: 0,
            published: 0,
            failed: 0,
            skipped: 0,
        }
    );

    const completed = counts.published + counts.failed + counts.skipped;
    return {
        ...counts,
        completed,
        progress: counts.total ? Math.round((completed / counts.total) * 100) : 0,
    };
}

function escapeXml(value: string) {
    return value
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&apos;');
}

function slugify(value: string) {
    return value
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 80) || 'submission';
}

function toAbsoluteUrl(value: string) {
    if (/^https?:\/\//i.test(value)) return value;
    return new URL(value, NEXT_PUBLIC_APP_URL).toString();
}

// Facebook fetches media by URL, which fails for files that only exist on this
// machine (local storage or a localhost app URL). Return the bytes so they can be
// uploaded directly instead.
async function readLocallyStoredAsset(value: string): Promise<Buffer | null> {
    let pathname = value;

    if (/^https?:\/\//i.test(value)) {
        const parsed = new URL(value);
        if (!['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)) return null;
        pathname = parsed.pathname;
    }

    if (!pathname.startsWith('/uploads/')) return null;

    const publicDir = join(process.cwd(), 'public');
    const filePath = join(publicDir, decodeURIComponent(pathname));
    if (!filePath.startsWith(publicDir + '/') || !existsSync(filePath)) return null;

    return readFile(filePath);
}

function wrapText(text: string, maxChars: number, maxLines: number) {
    const words = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
    if (!words.length) return [''];

    const lines: string[] = [];
    let current = '';

    for (const word of words) {
        const candidate = current ? `${current} ${word}` : word;
        if (candidate.length <= maxChars) {
            current = candidate;
            continue;
        }

        if (current) {
            lines.push(current);
        }
        current = word;

        if (lines.length >= maxLines - 1) {
            break;
        }
    }

    if (current && lines.length < maxLines) {
        lines.push(current);
    }

    if (words.join(' ').length > lines.join(' ').length) {
        const last = lines.length - 1;
        if (last >= 0) {
            lines[last] = `${lines[last].replace(/\s+$/g, '')}…`;
        }
    }

    return lines.slice(0, maxLines);
}

function textBlock(lines: string[], x: number, y: number, opts: {
    fontSize: number;
    lineHeight: number;
    fill?: string;
    weight?: number;
    letterSpacing?: number;
    opacity?: number;
    anchor?: 'start' | 'middle' | 'end';
}): string {
    const {
        fontSize,
        lineHeight,
        fill = '#ffffff',
        weight = 700,
        letterSpacing = 0,
        opacity = 1,
        anchor = 'start',
    } = opts;

    return `
      <text
        x="${x}"
        y="${y}"
        fill="${fill}"
        font-family="Arial, Helvetica, sans-serif"
        font-size="${fontSize}"
        font-weight="${weight}"
        letter-spacing="${letterSpacing}"
        opacity="${opacity}"
        text-anchor="${anchor}"
      >${lines
        .map((line, index) => `<tspan x="${x}" dy="${index === 0 ? 0 : lineHeight}">${escapeXml(line)}</tspan>`)
        .join('')}</text>
    `;
}

function buildLocationLabel(submission: SubmissionPayload) {
    const parts = [submission.state, submission.district, submission.constituency]
        .filter(Boolean)
        .map((part) => escapeXml(String(part)));

    return parts.length ? parts.join(' • ') : escapeXml(submission.district);
}

function buildCaption(submission: SubmissionPayload) {
    // Relayed Telegram broadcasts are posted exactly as the sender wrote them.
    const override = (submission.metadata as { captionOverride?: unknown } | null | undefined)?.captionOverride;
    if (typeof override === 'string') {
        // May be empty: a photo/video sent without a caption is posted without one.
        return override.trim();
    }

    const location = [submission.constituency, submission.district, submission.state]
        .filter(Boolean)
        .join(', ');

    const hashtags = ['#TDP', '#Telangana', '#TeluguDesamParty'];
    const body = submission.body.trim();
    const pieces = [
        submission.title.trim(),
        body,
        location ? `Location: ${location}` : '',
        submission.contactName ? `Contact: ${submission.contactName}` : '',
        ...hashtags,
    ].filter(Boolean);

    return pieces.join('\n\n');
}

function normalizeCaptionForSafety(value: string) {
    return value
        .toLowerCase()
        .replace(/https?:\/\/\S+/g, ' ')
        .replace(/[^\p{L}\p{N}#]+/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function analyzeCaptionSafety(caption: string) {
    const warnings: string[] = [];
    const hashtags = caption.match(/#[\p{L}\p{N}_]+/gu) || [];
    const urls = caption.match(/https?:\/\/\S+/gi) || [];
    const mentions = caption.match(/@[\w.]+/g) || [];
    const words = caption.split(/\s+/).filter(Boolean);
    const uppercaseWords = words.filter((word) => word.length > 3 && word === word.toUpperCase());
    const repeatedHashtags = new Set<string>();
    const seenHashtags = new Set<string>();

    for (const hashtag of hashtags.map((tag) => tag.toLowerCase())) {
        if (seenHashtags.has(hashtag)) repeatedHashtags.add(hashtag);
        seenHashtags.add(hashtag);
    }

    if (hashtags.length > 8) {
        warnings.push('Too many hashtags. Keep hashtags focused and avoid spam-like reach gaming.');
    }
    if (repeatedHashtags.size > 0) {
        warnings.push('Repeated hashtags detected. Remove duplicate hashtags before publishing.');
    }
    if (urls.length > 2) {
        warnings.push('Too many links. Posts with multiple links can look spammy.');
    }
    if (mentions.length > 5) {
        warnings.push('Too many mentions. Mass tagging can trigger spam review.');
    }
    if (words.length >= 12 && uppercaseWords.length / words.length > 0.35) {
        warnings.push('Too much all-caps text. Rewrite in normal sentence case.');
    }
    if (caption.length > 5000) {
        warnings.push('Caption is very long. Keep posts concise and relevant.');
    }
    if (/(like\s+and\s+share|share\s+maximum|viral|follow\s+for\s+follow|click\s+here)/i.test(caption)) {
        warnings.push('Engagement-bait or spam-like phrasing detected.');
    }

    return warnings;
}

function platformDailyLimit(platform: MetaAccountRecord['platform']) {
    return platform === 'INSTAGRAM_BUSINESS' ? INSTAGRAM_DAILY_POST_LIMIT : FACEBOOK_DAILY_POST_LIMIT;
}

async function buildPublishSafetyPlan(args: {
    submissionId: string;
    caption: string;
    accounts: MetaAccountRecord[];
    baseTime: Date;
}) {
    const warnings = analyzeCaptionSafety(args.caption);
    const hardBlocks: string[] = [];
    const batchSize = MAX_TARGET_ACCOUNTS_PER_POST;
    const batchCount = Math.max(1, Math.ceil(args.accounts.length / batchSize));
    const batchSpacingMinutes = Math.max(
        ACCOUNT_POST_COOLDOWN_MINUTES + 3,
        batchSize * MULTI_ACCOUNT_STAGGER_MINUTES
    );
    // Optional random extra gap per page, so posts do not land on an exact clock rhythm.
    const staggerJitterMs = Math.max(0, MULTI_ACCOUNT_STAGGER_JITTER_SECONDS) * 1000;
    let jitterOffsetMs = 0;

    const normalizedCaption = normalizeCaptionForSafety(args.caption);
    const duplicateLookback = new Date(Date.now() - DUPLICATE_LOOKBACK_DAYS * 24 * 60 * 60 * 1000);
    const dailyLookback = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const accountPlan: PublishSafetySummary['accountPlan'] = [];
    // Jobs are keyed by targetKey (= account id) for both database and env-configured pages.
    const selectedAccountIds = args.accounts.map((account) => account.id);

    const recentJobs = selectedAccountIds.length
        ? await prisma.publishJob.findMany({
            where: {
                targetKey: { in: selectedAccountIds },
                createdAt: { gte: duplicateLookback },
                status: { not: 'SKIPPED' },
            },
            select: {
                targetKey: true,
                caption: true,
                createdAt: true,
                publishedAt: true,
                nextAttemptAt: true,
                status: true,
            },
        })
        : [];

    args.accounts.forEach((account, index) => {
        const batchIndex = Math.floor(index / batchSize);
        const positionInBatch = index % batchSize;
        const batchBaseTime = new Date(args.baseTime.getTime() + batchIndex * batchSpacingMinutes * 60 * 1000);
        const accountJobs = recentJobs.filter((job) => job.targetKey === account.id);
        // Empty captions (photo-only posts) and failed attempts never count as duplicates.
        const duplicateJob = normalizedCaption
            ? accountJobs.find(
                (job) =>
                    job.status !== 'FAILED' &&
                    job.caption &&
                    normalizeCaptionForSafety(job.caption) === normalizedCaption
            )
            : undefined;

        if (duplicateJob) {
            hardBlocks.push(
                `Duplicate content was already queued or published for ${account.label} in the last ${DUPLICATE_LOOKBACK_DAYS} days.`
            );
        }

        const postsLastDay = accountJobs.filter((job) => {
            const activityTime = job.publishedAt || job.nextAttemptAt || job.createdAt;
            return activityTime >= dailyLookback && !['FAILED', 'SKIPPED'].includes(job.status);
        }).length;

        if (postsLastDay >= platformDailyLimit(account.platform)) {
            hardBlocks.push(
                `${account.label} reached the app safety limit of ${platformDailyLimit(account.platform)} posts in 24 hours.`
            );
        }

        const latestActivityTime = accountJobs
            .map((job) => job.publishedAt || job.nextAttemptAt || job.createdAt)
            .sort((left, right) => right.getTime() - left.getTime())[0];
        const cooldownUntil = latestActivityTime
            ? new Date(latestActivityTime.getTime() + ACCOUNT_POST_COOLDOWN_MINUTES * 60 * 1000)
            : null;
        if (index > 0) jitterOffsetMs += Math.round(Math.random() * staggerJitterMs);
        const staggeredTime = new Date(
            batchBaseTime.getTime() + positionInBatch * MULTI_ACCOUNT_STAGGER_MINUTES * 60 * 1000 + jitterOffsetMs
        );
        const plannedTime = cooldownUntil && cooldownUntil > staggeredTime ? cooldownUntil : staggeredTime;

        if (cooldownUntil && cooldownUntil > args.baseTime) {
            warnings.push(
                `${account.label} is being delayed until ${cooldownUntil.toISOString()} to respect the cooldown window.`
            );
        }

        accountPlan.push({
            accountId: account.id,
            label: account.label,
            platform: account.platform,
            scheduledFor: plannedTime.toISOString(),
        });
    });

    if (args.accounts.length > batchSize) {
        warnings.push(
            `This post will continue in ${batchCount} saved batches of up to ${batchSize} Facebook Pages each.`
        );
    }

    return {
        blocked: hardBlocks.length > 0,
        warnings: [...hardBlocks, ...warnings],
        accountPlan,
    };
}

function buildPosterSvg(submission: SubmissionPayload, variant: LayoutVariant) {
    const width = 1080;
    const height = variant === 'feed' ? 1350 : 1920;
    const titleMaxChars = variant === 'feed' ? 22 : 24;
    const bodyMaxChars = variant === 'feed' ? 42 : 38;
    const titleLines = wrapText(submission.title, titleMaxChars, variant === 'feed' ? 4 : 5);
    const bodyLines = wrapText(submission.body, bodyMaxChars, variant === 'feed' ? 7 : 10);
    const topY = variant === 'feed' ? 130 : 190;
    const titleY = variant === 'feed' ? 300 : 420;
    const bodyY = variant === 'feed' ? 540 : 760;
    const footerY = variant === 'feed' ? 1220 : 1760;
    const badgeY = variant === 'feed' ? 210 : 300;

    return `
    <svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#0d2f6b" />
          <stop offset="55%" stop-color="#0a1d47" />
          <stop offset="100%" stop-color="#061026" />
        </linearGradient>
        <linearGradient id="accent" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="#f7d43a" />
          <stop offset="100%" stop-color="#ffd54d" />
        </linearGradient>
      </defs>
      <rect width="1080" height="${height}" fill="url(#bg)" />
      <circle cx="920" cy="${variant === 'feed' ? 150 : 230}" r="220" fill="#f7d43a" opacity="0.12" />
      <circle cx="110" cy="${variant === 'feed' ? 1110 : 1540}" r="180" fill="#ffffff" opacity="0.06" />
      <rect x="84" y="84" width="912" height="${height - 168}" rx="42" fill="#07112a" opacity="0.78" />
      <rect x="84" y="84" width="16" height="${height - 168}" rx="8" fill="url(#accent)" />
      <rect x="126" y="${badgeY}" width="250" height="56" rx="28" fill="#ffffff" opacity="0.1" />
      ${textBlock(['TDP SOCIAL DESK'], 250, badgeY + 38, {
        fontSize: 22,
        lineHeight: 28,
        fill: '#f7d43a',
        weight: 700,
        letterSpacing: 3,
      })}
      ${textBlock([buildLocationLabel(submission)], 150, topY, {
        fontSize: 24,
        lineHeight: 30,
        fill: '#d7e6ff',
        weight: 500,
      })}
      ${textBlock(titleLines, 150, titleY, {
        fontSize: variant === 'feed' ? 66 : 74,
        lineHeight: variant === 'feed' ? 78 : 84,
        fill: '#ffffff',
        weight: 800,
      })}
      <rect x="150" y="${bodyY - 54}" width="160" height="8" rx="4" fill="url(#accent)" />
      ${textBlock(bodyLines, 150, bodyY, {
        fontSize: variant === 'feed' ? 32 : 34,
        lineHeight: variant === 'feed' ? 46 : 48,
        fill: '#f2f5ff',
        weight: 400,
        opacity: 0.96,
      })}
      <rect x="150" y="${footerY - 58}" width="780" height="1" fill="#ffffff" opacity="0.15" />
      ${textBlock([
        submission.source ? `Source: ${submission.source}` : 'Source: District Desk',
        submission.contactName ? `Contact: ${submission.contactName}` : '',
      ].filter(Boolean), 150, footerY, {
        fontSize: 22,
        lineHeight: 30,
        fill: '#cbd6f3',
        weight: 500,
      })}
      ${submission.referenceUrl ? textBlock([submission.referenceUrl], 150, footerY + (variant === 'feed' ? 54 : 56), {
        fontSize: 18,
        lineHeight: 22,
        fill: '#8ea3d8',
        weight: 400,
      }) : ''}
      <circle cx="898" cy="${variant === 'feed' ? 1140 : 1650}" r="98" fill="#f7d43a" opacity="0.14" />
      <circle cx="898" cy="${variant === 'feed' ? 1140 : 1650}" r="54" fill="#f7d43a" opacity="0.24" />
      <text x="898" y="${variant === 'feed' ? 1147 : 1656}" fill="#ffffff" font-family="Arial, Helvetica, sans-serif" font-size="24" font-weight="700" text-anchor="middle">TDP</text>
    </svg>`;
}

async function renderSvgToPng(svg: string) {
    return sharp(Buffer.from(svg), { density: 300 }).png().toBuffer();
}

function resolveFfmpegPath() {
    const candidates = [
        process.env.FFMPEG_PATH,
        '/opt/homebrew/bin/ffmpeg',
        '/usr/local/bin/ffmpeg',
        'ffmpeg',
    ].filter(Boolean) as string[];

    return candidates.find((candidate) => candidate === 'ffmpeg' || existsSync(candidate)) || 'ffmpeg';
}

async function renderVideoFromPng(pngPath: string, outputPath: string) {
    const ffmpeg = resolveFfmpegPath();
    const args = [
        '-y',
        '-loop',
        '1',
        '-i',
        pngPath,
        '-t',
        '6',
        '-vf',
        "zoompan=z='min(1.08,1+0.00045*on)':d=180:s=1080x1920:fps=30,fade=t=in:st=0:d=0.5,fade=t=out:st=5.5:d=0.5,format=yuv420p",
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-movflags',
        '+faststart',
        outputPath,
    ];

    await execFileAsync(ffmpeg, args, { maxBuffer: 20 * 1024 * 1024 });
}

async function uploadRenderedBuffer(
    buffer: Buffer,
    originalName: string,
    folder: string
): Promise<{ url: string; key: string }> {
    return uploadFile(buffer, originalName, folder);
}

export async function renderSubmissionAssets(submission: SubmissionPayload) {
    const slug = slugify(submission.title);
    const tempDir = await mkdtemp(join(tmpdir(), 'tdp-publish-'));

    try {
        const feedSvg = buildPosterSvg(submission, 'feed');
        const reelSvg = buildPosterSvg(submission, 'reel');

        const feedPng = await renderSvgToPng(feedSvg);
        const reelPng = await renderSvgToPng(reelSvg);

        const feedUpload = await uploadRenderedBuffer(feedPng, `${slug}-poster.png`, 'submissions');

        const reelPngPath = join(tempDir, `${slug}-reel-source.png`);
        const reelMp4Path = join(tempDir, `${slug}-reel.mp4`);
        await writeFile(reelPngPath, reelPng);
        await renderVideoFromPng(reelPngPath, reelMp4Path);

        const reelBuffer = await readFile(reelMp4Path);
        const reelUpload = await uploadRenderedBuffer(reelBuffer, `${slug}-reel.mp4`, 'submissions');

        return {
            poster: {
                kind: 'POSTER' as const,
                format: '1080x1350',
                mimeType: 'image/png',
                url: feedUpload.url,
                key: feedUpload.key,
                width: 1080,
                height: 1350,
            } satisfies RenderedAssetRecord,
            reel: {
                kind: 'VIDEO' as const,
                format: '1080x1920',
                mimeType: 'video/mp4',
                url: reelUpload.url,
                key: reelUpload.key,
                width: 1080,
                height: 1920,
                durationSeconds: 6,
            } satisfies RenderedAssetRecord,
        };
    } finally {
        await rm(tempDir, { recursive: true, force: true });
    }
}

function normalizeScheduledFor(value?: string | Date | null) {
    if (!value) return null;
    const scheduledFor = value instanceof Date ? value : new Date(value);
    return Number.isNaN(scheduledFor.getTime()) ? null : scheduledFor;
}

function retryDelayMs(attemptNumber: number) {
    return Math.min(60 * 60 * 1000, 60 * 1000 * Math.pow(2, Math.max(0, attemptNumber - 1)));
}

function isPermanentMetaPublishError(error?: string) {
    if (!error) return false;

    return [
        'error validating access token',
        'session has expired',
        'requires both pages_read_engagement and pages_manage_posts',
        'sufficient administrative permission',
        'missing a page token',
        'missing a token',
        'permission',
        'permissions',
        'oauth',
    ].some((pattern) => error.toLowerCase().includes(pattern));
}

function getAccountAccessToken(account: MetaAccountRecord) {
    return account.pageAccessToken || META_PAGE_ACCESS_TOKEN || '';
}

function getAccountExternalId(account: MetaAccountRecord) {
    if (account.platform === 'INSTAGRAM_BUSINESS') {
        return account.instagramAccountId || account.externalId || META_INSTAGRAM_BUSINESS_ID;
    }
    return account.externalId || META_PAGE_ID;
}

function getAssetForAccount(
    account: MetaAccountRecord,
    mediaAssets: {
        image?: StoredRenderedAssetRecord;
        video?: StoredRenderedAssetRecord;
    }
) {
    if (account.platform === 'INSTAGRAM_BUSINESS') {
        return mediaAssets.video || mediaAssets.image || null;
    }

    return mediaAssets.video || mediaAssets.image || null;
}

function getFormatForAccount(account: MetaAccountRecord, asset?: StoredRenderedAssetRecord | null) {
    if (account.platform === 'INSTAGRAM_BUSINESS' && asset?.kind === 'VIDEO') return 'REEL';
    return 'FEED';
}

function getSubmissionAttachments(submission: SubmissionPayload): SubmissionAttachmentRecord[] {
    if (!submission.metadata || typeof submission.metadata !== 'object') return [];

    const metadata = submission.metadata as {
        telegram?: {
            attachments?: SubmissionAttachmentRecord[];
        };
    };

    return Array.isArray(metadata.telegram?.attachments) ? metadata.telegram.attachments : [];
}

function isVideoAttachment(attachment: SubmissionAttachmentRecord) {
    return attachment.kind === 'video' || attachment.mimeType?.startsWith('video/');
}

function isImageAttachment(attachment: SubmissionAttachmentRecord) {
    return attachment.kind === 'photo' || attachment.mimeType?.startsWith('image/');
}

function attachmentToAssetRecord(attachment: SubmissionAttachmentRecord): RenderedAssetRecord | null {
    if (!attachment.storageUrl || !attachment.storageKey) return null;

    if (isVideoAttachment(attachment)) {
        return {
            kind: 'VIDEO',
            format: 'original-video',
            mimeType: attachment.mimeType || 'video/mp4',
            url: attachment.storageUrl,
            key: attachment.storageKey,
            width: attachment.width || 0,
            height: attachment.height || 0,
            durationSeconds: attachment.durationSeconds,
        };
    }

    if (isImageAttachment(attachment)) {
        return {
            kind: 'POSTER',
            format: 'original-image',
            mimeType: attachment.mimeType || 'image/jpeg',
            url: attachment.storageUrl,
            key: attachment.storageKey,
            width: attachment.width || 0,
            height: attachment.height || 0,
        };
    }

    return null;
}

async function upsertOriginalSubmissionAssets(
    submissionId: string,
    submission: SubmissionPayload
): Promise<{
    image?: StoredRenderedAssetRecord;
    video?: StoredRenderedAssetRecord;
}> {
    const attachments = getSubmissionAttachments(submission);
    const video = attachments.find(isVideoAttachment);
    const image = attachments.find(isImageAttachment);
    const result: {
        image?: StoredRenderedAssetRecord;
        video?: StoredRenderedAssetRecord;
    } = {};

    const videoAsset = video ? attachmentToAssetRecord(video) : null;
    if (videoAsset) {
        const storedVideo = await prisma.renderedAsset.upsert({
            where: {
                submissionId_kind_format: {
                    submissionId,
                    kind: 'VIDEO',
                    format: videoAsset.format,
                },
            },
            update: {
                mimeType: videoAsset.mimeType,
                url: videoAsset.url,
                key: videoAsset.key,
                width: videoAsset.width || null,
                height: videoAsset.height || null,
                durationSeconds: videoAsset.durationSeconds || null,
            },
            create: {
                submissionId,
                kind: 'VIDEO',
                format: videoAsset.format,
                mimeType: videoAsset.mimeType,
                url: videoAsset.url,
                key: videoAsset.key,
                width: videoAsset.width || null,
                height: videoAsset.height || null,
                durationSeconds: videoAsset.durationSeconds || null,
            },
        });
        result.video = storedVideo as StoredRenderedAssetRecord;
    }

    const imageAsset = image ? attachmentToAssetRecord(image) : null;
    if (imageAsset) {
        const storedImage = await prisma.renderedAsset.upsert({
            where: {
                submissionId_kind_format: {
                    submissionId,
                    kind: 'POSTER',
                    format: imageAsset.format,
                },
            },
            update: {
                mimeType: imageAsset.mimeType,
                url: imageAsset.url,
                key: imageAsset.key,
                width: imageAsset.width || null,
                height: imageAsset.height || null,
                durationSeconds: null,
            },
            create: {
                submissionId,
                kind: 'POSTER',
                format: imageAsset.format,
                mimeType: imageAsset.mimeType,
                url: imageAsset.url,
                key: imageAsset.key,
                width: imageAsset.width || null,
                height: imageAsset.height || null,
            },
        });
        result.image = storedImage as StoredRenderedAssetRecord;
    }

    return result;
}

function getSubmissionStatusFromJobs(
    jobStatuses: Array<'QUEUED' | 'SCHEDULED' | 'READY' | 'RETRYING' | 'PUBLISHING' | 'RENDERING' | 'PUBLISHED' | 'FAILED' | 'SKIPPED'>
) {
    if (!jobStatuses.length) return 'READY' as const;
    if (jobStatuses.every((status) => status === 'PUBLISHED')) return 'PUBLISHED' as const;
    if (
        jobStatuses.some((status) => status === 'PUBLISHED') &&
        jobStatuses.every((status) => ['PUBLISHED', 'SKIPPED'].includes(status))
    ) {
        return 'PUBLISHED' as const;
    }
    if (jobStatuses.some((status) => ['QUEUED', 'SCHEDULED', 'RETRYING', 'PUBLISHING', 'RENDERING'].includes(status))) {
        return 'SCHEDULED' as const;
    }
    if (jobStatuses.every((status) => ['FAILED', 'SKIPPED'].includes(status))) return 'FAILED' as const;
    if (jobStatuses.some((status) => status === 'FAILED')) return 'FAILED' as const;
    if (jobStatuses.some((status) => status === 'PUBLISHED')) return 'PUBLISHED' as const;
    if (jobStatuses.some((status) => status === 'READY')) return 'READY' as const;
    return 'READY' as const;
}

// Accounts that only exist in env config (not SocialAccount rows) use ids starting with "__".
function isVirtualAccountId(id: string) {
    return id.startsWith('__');
}

/**
 * META_PAGES_JSON: Facebook pages kept in env instead of the database. Accepts the raw
 * Graph API `me/accounts` response ({"data":[...]}) or a plain array of {id, name, access_token}.
 * Pages are published in the order listed.
 */
function getEnvPageAccounts(): MetaAccountRecord[] {
    const raw = process.env.META_PAGES_JSON;
    if (!raw?.trim()) return [];

    try {
        const parsed = JSON.parse(raw) as unknown;
        const list = Array.isArray(parsed) ? parsed : (parsed as { data?: unknown[] })?.data;
        if (!Array.isArray(list)) return [];

        return list
            .map((page) => page as { id?: string | number; name?: string; access_token?: string })
            .filter((page) => page.id && page.access_token)
            .map((page) => ({
                id: `__env-page-${page.id}__`,
                platform: 'FACEBOOK_PAGE' as const,
                label: page.name || String(page.id),
                externalId: String(page.id),
                pageAccessToken: page.access_token!,
                pageName: page.name || String(page.id),
                isActive: true,
            }));
    } catch (error) {
        console.error('Invalid META_PAGES_JSON:', error);
        return [];
    }
}

async function resolveMetaAccounts(targetAccountIds?: string[]) {
    const databaseAccounts = await prisma.socialAccount.findMany({
        where: {
            isActive: true,
            platform: 'FACEBOOK_PAGE',
            ...(targetAccountIds?.length ? { id: { in: targetAccountIds } } : {}),
        },
        orderBy: [{ platform: 'asc' }, { label: 'asc' }],
    });

    if (databaseAccounts.length > 0) {
        return databaseAccounts as MetaAccountRecord[];
    }

    const fallbackAccounts: MetaAccountRecord[] = [...getEnvPageAccounts()];
    if (fallbackAccounts.length === 0 && META_PAGE_ACCESS_TOKEN && META_PAGE_ID) {
        fallbackAccounts.push({
            id: '__default-facebook-page__',
            platform: 'FACEBOOK_PAGE',
            label: 'Default Facebook Page',
            externalId: META_PAGE_ID,
            pageAccessToken: META_PAGE_ACCESS_TOKEN,
            pageName: 'Default Facebook Page',
            isActive: true,
        });
    }

    if (targetAccountIds?.length) {
        return fallbackAccounts.filter((account) => targetAccountIds.includes(account.id));
    }

    return fallbackAccounts;
}

async function publishToFacebookPage(args: {
    caption: string;
    asset?: PublishableAssetRecord | null;
    account: MetaAccountRecord;
}): Promise<Omit<PublishStepResult, 'platform' | 'format'>> {
    const pageId = getAccountExternalId(args.account);
    const token = getAccountAccessToken(args.account);

    if (!token || !pageId) {
        return {
            status: 'READY',
            error: `Facebook account ${args.account.label} is missing a page token or page id`,
        };
    }

    if (!args.asset) {
        const body = new URLSearchParams();
        body.set('access_token', token);
        body.set('message', args.caption);

        const response = await fetch(`https://graph.facebook.com/${META_GRAPH_API_VERSION}/${pageId}/feed`, {
            method: 'POST',
            body,
        });

        const payload = await response.json().catch(() => ({}));

        if (!response.ok) {
            return {
                status: 'FAILED',
                error: payload?.error?.message || 'Facebook text publishing failed',
            };
        }

        return {
            status: 'PUBLISHED',
            remotePostId: payload.id,
        };
    }

    const endpoint = args.asset.kind === 'VIDEO' ? 'videos' : 'photos';
    const body = new FormData();
    body.append('access_token', token);
    const localBytes = await readLocallyStoredAsset(args.asset.url);
    if (localBytes) {
        const fileName = args.asset.key.split('/').pop() || (args.asset.kind === 'VIDEO' ? 'video.mp4' : 'image.jpg');
        body.append('source', new Blob([new Uint8Array(localBytes)], { type: args.asset.mimeType }), fileName);
    } else {
        body.append(args.asset.kind === 'VIDEO' ? 'file_url' : 'url', toAbsoluteUrl(args.asset.url));
    }
    body.append(args.asset.kind === 'VIDEO' ? 'description' : 'caption', args.caption);

    const response = await fetch(`https://graph.facebook.com/${META_GRAPH_API_VERSION}/${pageId}/${endpoint}`, {
        method: 'POST',
        body,
    });

    const payload = await response.json().catch(() => ({}));

    if (!response.ok) {
        return {
            status: 'FAILED',
            error: payload?.error?.message || 'Facebook publishing failed',
        };
    }

    return {
        status: 'PUBLISHED',
        remotePostId: payload.id || payload.post_id,
        remoteUrl: payload.permalink_url,
    };
}

async function publishToInstagramBusiness(): Promise<Omit<PublishStepResult, 'platform' | 'format'>> {
    return {
        status: 'SKIPPED',
        error: 'Instagram publishing is temporarily disabled in Facebook-only mode.',
    };
}

async function updateSubmissionMetadata(submissionId: string, patch: Record<string, unknown>) {
    const submission = await prisma.contentSubmission.findUnique({
        where: { id: submissionId },
        select: { metadata: true },
    });

    const currentMetadata =
        submission?.metadata && typeof submission.metadata === 'object'
            ? (submission.metadata as Record<string, unknown>)
            : {};

    await prisma.contentSubmission.update({
        where: { id: submissionId },
        data: {
            metadata: {
                ...currentMetadata,
                ...patch,
            } as Prisma.InputJsonValue,
        },
    });
}

async function refreshSubmissionQueueState(submissionId: string) {
    const [submission, jobs] = await Promise.all([
        prisma.contentSubmission.findUnique({
            where: { id: submissionId },
            select: { metadata: true },
        }),
        prisma.publishJob.findMany({
            where: { submissionId },
            select: { status: true },
        }),
    ]);

    const currentMetadata =
        submission?.metadata && typeof submission.metadata === 'object'
            ? (submission.metadata as Record<string, unknown>)
            : {};
    const status = getSubmissionStatusFromJobs(jobs.map((job) => job.status as PublishJobState));
    const publishSummary = {
        ...buildPublishJobSummary(jobs),
        paused: isSubmissionPublishingPaused(currentMetadata),
        updatedAt: new Date().toISOString(),
    };

    await prisma.contentSubmission.update({
        where: { id: submissionId },
        data: {
            status,
            metadata: {
                ...currentMetadata,
                publishSummary,
            } as Prisma.InputJsonValue,
        },
    });

    return publishSummary;
}

export async function queueSubmissionPublishing(
    submissionId: string,
    options: PublishQueueOptions = {}
): Promise<QueueSubmissionResult> {
    const submission = await prisma.contentSubmission.findUnique({
        where: { id: submissionId },
    });

    if (!submission) {
        throw new Error('Submission not found');
    }

    if (submission.status === 'REJECTED') {
        throw new Error('Rejected submissions cannot be queued');
    }

    const scheduledFor = normalizeScheduledFor(options.scheduledFor);
    const shouldSchedule = Boolean(scheduledFor && scheduledFor.getTime() > Date.now());
    const accounts = await resolveMetaAccounts(options.targetAccountIds);

    if (!accounts.length) {
        throw new Error('No active Meta accounts are connected');
    }

    const caption = buildCaption(submission);
    const safety = await buildPublishSafetyPlan({
        submissionId,
        caption,
        accounts,
        baseTime: scheduledFor ?? new Date(),
    });

    if (safety.blocked) {
        await updateSubmissionMetadata(submissionId, {
            safetyBlockedAt: new Date().toISOString(),
            safetyWarnings: safety.warnings,
        });

        throw new Error(`Publishing safety wall blocked this post: ${safety.warnings.join(' ')}`);
    }

    const mediaAssets = await upsertOriginalSubmissionAssets(submissionId, submission);
    const queueTime = scheduledFor ?? new Date();
    const createdAccountIds: string[] = [];
    const hasFutureJobs = safety.accountPlan.some((plan) => new Date(plan.scheduledFor).getTime() > Date.now());

    await prisma.contentSubmission.update({
        where: { id: submissionId },
        data: {
            status: shouldSchedule || hasFutureJobs ? 'SCHEDULED' : 'READY',
        },
    });

    for (const account of accounts) {
        const asset = getAssetForAccount(account, mediaAssets);
        const platform = account.platform;
        const format = getFormatForAccount(account, asset);
        const targetKey = account.id;
        const plannedAccountTime = safety.accountPlan.find((plan) => plan.accountId === account.id);
        const accountQueueTime = plannedAccountTime ? new Date(plannedAccountTime.scheduledFor) : queueTime;
        const jobStatus = accountQueueTime.getTime() > Date.now() ? 'SCHEDULED' : 'QUEUED';

        await prisma.publishJob.upsert({
            where: {
                submissionId_targetKey_platform_format: {
                    submissionId,
                    targetKey,
                    platform,
                    format,
                },
            },
            update: {
                socialAccountId: isVirtualAccountId(account.id) ? null : account.id,
                targetKey,
                assetId: asset?.id || null,
                caption,
                status: jobStatus,
                scheduledFor: accountQueueTime,
                nextAttemptAt: accountQueueTime,
                lastAttemptAt: null,
                publishedAt: null,
                attempts: 0,
                maxRetries: 3,
                lastError: null,
                requestPayload: {
                    platform,
                    format,
                    assetUrl: asset?.url || null,
                    accountId: account.id,
                    scheduledFor: accountQueueTime.toISOString(),
                    safetyWarnings: safety.warnings,
                },
                responsePayload: Prisma.DbNull,
            },
            create: {
                submissionId,
                socialAccountId: isVirtualAccountId(account.id) ? null : account.id,
                targetKey,
                platform,
                format,
                assetId: asset?.id || null,
                caption,
                status: jobStatus,
                scheduledFor: accountQueueTime,
                nextAttemptAt: accountQueueTime,
                attempts: 0,
                maxRetries: 3,
                requestPayload: {
                    platform,
                    format,
                    assetUrl: asset?.url || null,
                    accountId: account.id,
                    scheduledFor: accountQueueTime.toISOString(),
                    safetyWarnings: safety.warnings,
                },
            },
        });

        createdAccountIds.push(account.id);
    }

    await updateSubmissionMetadata(submissionId, {
        lastQueuedAt: new Date().toISOString(),
        queuedFor: queueTime.toISOString(),
        targetAccountIds: createdAccountIds,
        safetyWarnings: safety.warnings,
        safetyAccountPlan: safety.accountPlan,
    });

    await refreshSubmissionQueueState(submissionId);

    return {
        submissionId,
        status: hasFutureJobs ? 'SCHEDULED' : 'READY',
        scheduledFor: hasFutureJobs
            ? safety.accountPlan[0]?.scheduledFor || queueTime.toISOString()
            : null,
        accountIds: createdAccountIds,
        jobsCreated: accounts.length,
        safety,
    };
}

async function updateJobAfterAttempt(
    jobId: string,
    patch: Prisma.PublishJobUpdateInput
) {
    await prisma.publishJob.update({
        where: { id: jobId },
        data: patch,
    });
}

async function processPublishJob(jobId: string) {
    const job = await prisma.publishJob.findUnique({
        where: { id: jobId },
        include: {
            asset: true,
            socialAccount: true,
            submission: true,
        },
    });

    if (!job) {
        throw new Error('Publish job not found');
    }

    if (job.status === 'PUBLISHED' || job.status === 'FAILED' || job.status === 'SKIPPED') {
        return {
            jobId: job.id,
            status: job.status,
            error: job.lastError || null,
        };
    }

    const asset = job.asset;
    const account = job.socialAccount
        ? (job.socialAccount as MetaAccountRecord)
        : getEnvPageAccounts().find((envAccount) => envAccount.id === job.targetKey);

    const platform = job.platform;
    const caption = job.caption || buildCaption(job.submission);
    const assetRecord: PublishableAssetRecord | null = asset
        ? {
            kind: asset.kind,
            format: asset.format,
            mimeType: asset.mimeType,
            url: asset.url,
            key: asset.key,
            width: asset.width,
            height: asset.height,
            durationSeconds: asset.durationSeconds,
        }
        : null;

    const attemptNumber = job.attempts + 1;
    await prisma.publishJob.update({
        where: { id: job.id },
        data: {
            status: 'PUBLISHING',
            attempts: attemptNumber,
            lastAttemptAt: new Date(),
            lastError: null,
        },
    });

    let publishResult: Omit<PublishStepResult, 'platform' | 'format'>;
    if (platform === 'FACEBOOK_PAGE') {
        publishResult = await publishToFacebookPage({
            caption,
            asset: assetRecord,
            account:
                account ||
                ({
                    id: '__fallback-facebook__',
                    platform: 'FACEBOOK_PAGE',
                    label: 'Fallback Facebook Page',
                    externalId: META_PAGE_ID,
                    pageAccessToken: META_PAGE_ACCESS_TOKEN,
                    pageName: 'Fallback Facebook Page',
                    isActive: true,
                } as MetaAccountRecord),
        });
    } else {
        publishResult = await publishToInstagramBusiness();
    }

    if (publishResult.status === 'PUBLISHED') {
        await updateJobAfterAttempt(job.id, {
            status: 'PUBLISHED',
            remotePostId: publishResult.remotePostId || null,
            remoteUrl: publishResult.remoteUrl || null,
            lastError: null,
            nextAttemptAt: null,
            publishedAt: new Date(),
            responsePayload: {
                platform,
                status: publishResult.status,
                remotePostId: publishResult.remotePostId || null,
                remoteUrl: publishResult.remoteUrl || null,
            } as Prisma.InputJsonValue,
        });
    } else if (publishResult.status === 'READY') {
        await updateJobAfterAttempt(job.id, {
            status: 'READY',
            lastError: publishResult.error || null,
            nextAttemptAt: null,
            responsePayload: Prisma.DbNull,
        });
    } else if (publishResult.status === 'SKIPPED') {
        await updateJobAfterAttempt(job.id, {
            status: 'SKIPPED',
            lastError: publishResult.error || null,
            nextAttemptAt: null,
            responsePayload: {
                platform,
                status: publishResult.status,
                reason: publishResult.error || 'Publishing skipped',
            } as Prisma.InputJsonValue,
        });
    } else {
        const permanent = isPermanentMetaPublishError(publishResult.error);
        const retryable = !permanent && attemptNumber < job.maxRetries;
        const nextAttemptAt = retryable
            ? new Date(Date.now() + retryDelayMs(attemptNumber))
            : null;

        await updateJobAfterAttempt(job.id, {
            status: retryable ? 'RETRYING' : 'FAILED',
            lastError: publishResult.error || 'Publishing failed',
            nextAttemptAt,
            responsePayload: {
                platform,
                status: retryable ? 'RETRYING' : 'FAILED',
                error: publishResult.error || 'Publishing failed',
                permanent,
                retryAt: nextAttemptAt ? nextAttemptAt.toISOString() : null,
            } as Prisma.InputJsonValue,
        });
    }

    const updatedJob = await prisma.publishJob.findUnique({
        where: { id: job.id },
        select: { status: true, lastError: true, remotePostId: true, remoteUrl: true },
    });

    return {
        jobId: job.id,
        status: updatedJob?.status || 'FAILED',
        error: updatedJob?.lastError || null,
        remotePostId: updatedJob?.remotePostId || null,
        remoteUrl: updatedJob?.remoteUrl || null,
    };
}

async function reconcileSubmissionStatus(submissionId: string) {
    const summary = await refreshSubmissionQueueState(submissionId);
    return summary;
}

export async function runDuePublishJobs(options: RunDueJobsOptions = {}) {
    const now = options.now || new Date();
    const where: Prisma.PublishJobWhereInput = {
        status: { in: ['QUEUED', 'SCHEDULED', 'RETRYING'] },
        nextAttemptAt: { lte: now },
    };

    if (options.submissionId) {
        where.submissionId = options.submissionId;
    }

    const dueJobs = await prisma.publishJob.findMany({
        where,
        include: {
            submission: {
                select: { metadata: true },
            },
        },
        orderBy: [{ nextAttemptAt: 'asc' }, { createdAt: 'asc' }],
        take: options.limit || 25,
    });

    const results: Array<{
        jobId: string;
        status: string;
        error: string | null;
        remotePostId?: string | null;
        remoteUrl?: string | null;
    }> = [];

    for (const job of dueJobs) {
        if (isSubmissionPublishingPaused(job.submission.metadata)) {
            continue;
        }
        const result = await processPublishJob(job.id);
        results.push(result);
        await reconcileSubmissionStatus(job.submissionId);
    }

    return {
        processed: results.length,
        results,
    };
}

export async function scheduleOrPublishSubmission(
    submissionId: string,
    options: PublishQueueOptions = {}
) {
    const queueResult = await queueSubmissionPublishing(submissionId, options);
    const scheduledFor = normalizeScheduledFor(options.scheduledFor);

    if (scheduledFor && scheduledFor.getTime() > Date.now()) {
        return {
            ...queueResult,
            published: false,
            processed: 0,
            results: [],
        };
    }

    const publishResult = await runDuePublishJobs({
        submissionId,
        limit: 50,
        now: new Date(),
    });

    return {
        ...queueResult,
        published: true,
        ...publishResult,
    };
}

export async function retryFailedSubmissionJobs(
    submissionId: string,
    options: PublishQueueOptions = {}
) {
    const submission = await prisma.contentSubmission.findUnique({
        where: { id: submissionId },
    });

    if (!submission) {
        throw new Error('Submission not found');
    }

    if (submission.status === 'REJECTED') {
        throw new Error('Rejected submissions cannot be retried');
    }

    const failedJobs = await prisma.publishJob.findMany({
        where: {
            submissionId,
            status: 'FAILED',
            ...(options.targetAccountIds?.length
                ? { socialAccountId: { in: options.targetAccountIds } }
                : {}),
        },
        include: {
            socialAccount: true,
        },
        orderBy: [{ updatedAt: 'asc' }],
    });

    if (!failedJobs.length) {
        throw new Error('There are no failed page deliveries to retry');
    }

    const targetAccountIds = failedJobs
        .map((job) => job.socialAccountId)
        .filter((value): value is string => Boolean(value));
    const accounts = await resolveMetaAccounts(targetAccountIds);
    const caption = buildCaption(submission);
    const scheduledFor = normalizeScheduledFor(options.scheduledFor) ?? new Date();
    const safety = await buildPublishSafetyPlan({
        submissionId,
        caption,
        accounts,
        baseTime: scheduledFor,
    });

    if (safety.blocked) {
        await updateSubmissionMetadata(submissionId, {
            safetyBlockedAt: new Date().toISOString(),
            safetyWarnings: safety.warnings,
        });

        throw new Error(`Publishing safety wall blocked this retry: ${safety.warnings.join(' ')}`);
    }

    const accountPlanById = new Map(
        safety.accountPlan.map((plan) => [plan.accountId, plan] as const)
    );

    for (const job of failedJobs) {
        const plannedTime = job.socialAccountId
            ? accountPlanById.get(job.socialAccountId)?.scheduledFor
            : null;
        const nextAttemptAt = plannedTime ? new Date(plannedTime) : scheduledFor;
        const nextStatus = nextAttemptAt.getTime() > Date.now() ? 'SCHEDULED' : 'QUEUED';

        await prisma.publishJob.update({
            where: { id: job.id },
            data: {
                status: nextStatus,
                nextAttemptAt,
                scheduledFor: nextAttemptAt,
                attempts: 0,
                lastAttemptAt: null,
                publishedAt: null,
                lastError: null,
                remotePostId: null,
                remoteUrl: null,
                responsePayload: Prisma.DbNull,
                requestPayload: {
                    platform: job.platform,
                    format: job.format,
                    retriedAt: new Date().toISOString(),
                    scheduledFor: nextAttemptAt.toISOString(),
                    safetyWarnings: safety.warnings,
                },
            },
        });
    }

    await updateSubmissionMetadata(submissionId, {
        lastRetriedAt: new Date().toISOString(),
        safetyWarnings: safety.warnings,
        safetyAccountPlan: safety.accountPlan,
    });

    await refreshSubmissionQueueState(submissionId);

    if (scheduledFor.getTime() > Date.now()) {
        return {
            retried: failedJobs.length,
            processed: 0,
            published: false,
            safety,
        };
    }

    const publishResult = await runDuePublishJobs({
        submissionId,
        limit: failedJobs.length + 10,
        now: new Date(),
    });

    return {
        retried: failedJobs.length,
        published: true,
        safety,
        ...publishResult,
    };
}

export async function createAndPublishSubmission(
    submissionId: string,
    options: PublishQueueOptions = {}
) {
    return scheduleOrPublishSubmission(submissionId, options);
}
