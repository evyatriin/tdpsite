/**
 * Local Telegram bot runner (no public URL needed).
 *
 * Long-polls Telegram for new messages and hands each update to the running app's
 * webhook route (POST /api/telegram/webhook), so the exact same bot logic runs
 * locally as in production. Every minute it also triggers due Facebook publish jobs
 * (POST /api/cron/publish-jobs), so posts held back by the safety spacing still go out.
 *
 * Usage (with `npm run dev` running in another terminal):
 *   npm run telegram:poll
 *   npm run telegram:poll -- --baseUrl http://localhost:3000
 *   npm run telegram:poll -- --deleteWebhook   # if the bot currently has a webhook set
 */
import { loadEnvConfig } from '@next/env';
import { readFileSync, unlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

loadEnvConfig(process.cwd(), true);

// Only one poller may run per bot: two pollers each receive the same message and post it twice,
// and both would also run due publish jobs.
const LOCK_FILE = join(tmpdir(), 'tdpsite-telegram-poll.lock');

function acquireLock() {
    try {
        const existingPid = Number(readFileSync(LOCK_FILE, 'utf8').trim());
        if (existingPid && existingPid !== process.pid) {
            process.kill(existingPid, 0); // throws if that process is gone
            throw new Error(
                `Another Telegram poller is already running (pid ${existingPid}). Stop it first, or use that one.`
            );
        }
    } catch (error) {
        if (error instanceof Error && error.message.startsWith('Another Telegram poller')) throw error;
        // No lock file, or a stale one from a process that exited.
    }

    writeFileSync(LOCK_FILE, String(process.pid));
    const release = () => {
        try {
            if (readFileSync(LOCK_FILE, 'utf8').trim() === String(process.pid)) unlinkSync(LOCK_FILE);
        } catch {
            // already removed
        }
    };
    process.on('exit', release);
    process.on('SIGTERM', () => process.exit(0));
}

type CliOptions = Record<string, string | boolean | undefined>;

function parseArgs(argv: string[]) {
    const options: CliOptions = {};
    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        if (!arg.startsWith('--')) continue;
        const trimmed = arg.slice(2);
        const equalsIndex = trimmed.indexOf('=');
        if (equalsIndex >= 0) {
            options[trimmed.slice(0, equalsIndex)] = trimmed.slice(equalsIndex + 1);
            continue;
        }
        const next = argv[i + 1];
        if (!next || next.startsWith('--')) {
            options[trimmed] = true;
            continue;
        }
        options[trimmed] = next;
        i += 1;
    }
    return options;
}

function log(...parts: unknown[]) {
    console.log(new Date().toLocaleTimeString('en-IN', { hour12: false }), ...parts);
}

async function telegram<T>(token: string, method: string, payload: Record<string, unknown> = {}): Promise<T> {
    const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
    });
    const data = (await response.json().catch(() => ({}))) as { ok?: boolean; result?: T; description?: string };
    if (!response.ok || !data.ok) {
        throw new Error(data.description || `Telegram ${method} failed (${response.status})`);
    }
    return data.result as T;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function runDuePublishJobs(baseUrl: string, secret: string) {
    try {
        const response = await fetch(new URL('/api/cron/publish-jobs', baseUrl), {
            method: 'POST',
            headers: { 'x-cron-secret': secret },
        });
        const data = (await response.json().catch(() => ({}))) as { processed?: number };
        if (!response.ok) {
            log('publish-jobs:', response.status, JSON.stringify(data).slice(0, 200));
        } else if (data.processed) {
            log(`publish-jobs: processed ${data.processed} due job(s)`);
        }
    } catch (error) {
        log('publish-jobs: app not reachable —', error instanceof Error ? error.message : error);
    }
}

// Hourly: verify connected Facebook page tokens and re-sync them from the stored long-lived token.
async function runMetaTokenHealth(baseUrl: string, secret: string) {
    try {
        const response = await fetch(new URL('/api/cron/meta-token-health', baseUrl), {
            method: 'POST',
            headers: { 'x-cron-secret': secret },
        });
        const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
        const summary = (data.summary || data) as Record<string, unknown>;
        log(
            `meta-token-health: ${response.status}`,
            ['healthy', 'expiring', 'expired', 'invalid']
                .filter((key) => typeof summary[key] === 'number')
                .map((key) => `${key}=${summary[key]}`)
                .join(' ') || JSON.stringify(data).slice(0, 160)
        );
    } catch (error) {
        log('meta-token-health: app not reachable —', error instanceof Error ? error.message : error);
    }
}

async function main() {
    const args = parseArgs(process.argv.slice(2));
    const token = process.env.TELEGRAM_BOT_TOKEN;
    const baseUrl =
        (typeof args.baseUrl === 'string' ? args.baseUrl : undefined) ||
        process.env.NEXT_PUBLIC_APP_URL ||
        'http://localhost:3000';
    const webhookSecret = process.env.TELEGRAM_WEBHOOK_SECRET;
    const cronSecret = process.env.PUBLISH_CRON_SECRET;

    if (!token) {
        throw new Error('TELEGRAM_BOT_TOKEN is not set. Add it to .env.local (get it from @BotFather).');
    }

    acquireLock();

    const me = await telegram<{ username: string }>(token, 'getMe');
    const webhook = await telegram<{ url: string }>(token, 'getWebhookInfo');

    if (webhook.url) {
        if (!args.deleteWebhook) {
            throw new Error(
                `Bot @${me.username} has a webhook set (${webhook.url}). Telegram will not deliver updates to polling while it exists.\n` +
                    'Re-run with --deleteWebhook to remove it (the deployed bot at that URL stops receiving messages until you set it again).'
            );
        }
        await telegram(token, 'deleteWebhook', { drop_pending_updates: false });
        log(`Removed webhook ${webhook.url}`);
    }

    log(`Polling as @${me.username} → ${baseUrl}/api/telegram/webhook`);
    log(
        `Senders: ${process.env.TELEGRAM_BROADCAST_SENDER_IDS || '(none — set TELEGRAM_BROADCAST_SENDER_IDS)'} | ` +
            `Groups: ${process.env.TELEGRAM_BROADCAST_CHAT_IDS || '(none — set TELEGRAM_BROADCAST_CHAT_IDS)'}`
    );
    if (!cronSecret) log('PUBLISH_CRON_SECRET not set — scheduled Facebook posts will not be sent automatically.');

    let offset = 0;
    let lastPublishRun = 0;
    let lastTokenHealthRun = 0;
    const tokenHealthSecret = process.env.META_TOKEN_CRON_SECRET || cronSecret;
    let stopping = false;
    process.on('SIGINT', () => {
        stopping = true;
        log('Stopping…');
        process.exit(0);
    });

    while (!stopping) {
        if (cronSecret && Date.now() - lastPublishRun > 60_000) {
            lastPublishRun = Date.now();
            void runDuePublishJobs(baseUrl, cronSecret);
        }

        if (tokenHealthSecret && Date.now() - lastTokenHealthRun > 60 * 60_000) {
            lastTokenHealthRun = Date.now();
            void runMetaTokenHealth(baseUrl, tokenHealthSecret);
        }

        let updates: Array<{ update_id: number; message?: { chat?: { id: number; type: string }; from?: { id: number; first_name?: string }; text?: string; caption?: string } }> = [];
        try {
            updates = await telegram(token, 'getUpdates', {
                offset,
                timeout: 25,
                allowed_updates: ['message', 'edited_message', 'channel_post', 'edited_channel_post'],
            });
        } catch (error) {
            log('getUpdates failed:', error instanceof Error ? error.message : error);
            await sleep(5000);
            continue;
        }

        for (const update of updates) {
            const msg = update.message;
            const preview = (msg?.text || msg?.caption || (msg ? '[media]' : '[other update]')).replace(/\s+/g, ' ').slice(0, 60);
            log(`← ${msg?.chat?.type || '?'} ${msg?.chat?.id ?? ''} from ${msg?.from?.first_name || '?'} (${msg?.from?.id ?? '?'}): ${preview}`);

            try {
                const response = await fetch(new URL('/api/telegram/webhook', baseUrl), {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        ...(webhookSecret ? { 'x-telegram-bot-api-secret-token': webhookSecret } : {}),
                    },
                    body: JSON.stringify(update),
                });
                const result = (await response.json().catch(() => ({}))) as { message?: string; error?: string };
                log(`→ ${response.status} ${result.message || result.error || ''}`);
                // Acknowledge the update only once the app has handled it (even with an error
                // response), so messages are never re-posted twice.
                offset = update.update_id + 1;
            } catch (error) {
                // App is down: keep the update unacknowledged and retry it shortly.
                log('→ app not reachable (is `npm run dev` running?), retrying in 5s:', error instanceof Error ? error.message : error);
                await sleep(5000);
                break;
            }
        }
    }
}

main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
});

export {};
