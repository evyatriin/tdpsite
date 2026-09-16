type CliOptions = Record<string, string | boolean | undefined>;

function parseArgs(argv: string[]) {
    const options: CliOptions = {};

    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];

        if (!arg.startsWith('--')) continue;

        const trimmed = arg.slice(2);
        const equalsIndex = trimmed.indexOf('=');
        const key = equalsIndex >= 0 ? trimmed.slice(0, equalsIndex) : trimmed;
        const inlineValue = equalsIndex >= 0 ? trimmed.slice(equalsIndex + 1) : undefined;

        if (inlineValue !== undefined) {
            options[key] = inlineValue;
            continue;
        }

        const next = argv[i + 1];
        if (!next || next.startsWith('--')) {
            options[key] = true;
            continue;
        }

        options[key] = next;
        i += 1;
    }

    return options;
}

async function callTelegramApi(token: string, method: 'setWebhook' | 'deleteWebhook', payload: Record<string, unknown>) {
    const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.ok === false) {
        throw new Error(data.description || `Telegram ${method} failed`);
    }

    return data;
}

async function main() {
    const args = parseArgs(process.argv.slice(2));
    const token = typeof args.token === 'string' ? args.token : process.env.TELEGRAM_BOT_TOKEN;
    const webhookUrl =
        (typeof args.url === 'string' ? args.url : undefined) ||
        (typeof args.baseUrl === 'string' ? new URL('/api/telegram/webhook', args.baseUrl).toString() : undefined) ||
        (process.env.TELEGRAM_WEBHOOK_URL || '');
    const secret = typeof args.secret === 'string' ? args.secret : process.env.TELEGRAM_WEBHOOK_SECRET;

    if (!token) {
        throw new Error('TELEGRAM_BOT_TOKEN is not configured');
    }

    if (args.delete) {
        const data = await callTelegramApi(token, 'deleteWebhook', {
            drop_pending_updates: Boolean(args.dropPendingUpdates),
        });
        console.log(JSON.stringify(data, null, 2));
        return;
    }

    if (!webhookUrl) {
        throw new Error('Provide --url, --baseUrl, or TELEGRAM_WEBHOOK_URL');
    }

    const data = await callTelegramApi(token, 'setWebhook', {
        url: webhookUrl,
        secret_token: secret || undefined,
        drop_pending_updates: Boolean(args.dropPendingUpdates),
        allowed_updates: ['message', 'edited_message', 'channel_post', 'edited_channel_post'],
    });

    console.log(JSON.stringify(data, null, 2));
}

main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
});

export {};
