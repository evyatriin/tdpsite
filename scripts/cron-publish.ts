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

async function main() {
    const args = parseArgs(process.argv.slice(2));
    const baseUrl =
        (typeof args.baseUrl === 'string' ? args.baseUrl : undefined) ||
        process.env.BOT_API_BASE_URL ||
        process.env.NEXT_PUBLIC_APP_URL ||
        'http://localhost:3000';
    const secret = typeof args.secret === 'string' ? args.secret : process.env.PUBLISH_CRON_SECRET;

    if (!secret) {
        throw new Error('PUBLISH_CRON_SECRET is not configured');
    }

    const url = new URL('/api/cron/publish-jobs', baseUrl.replace(/\/$/, ''));
    if (typeof args.submissionId === 'string' && args.submissionId.length > 0) {
        url.searchParams.set('submissionId', args.submissionId);
    }
    if (typeof args.limit === 'string' && args.limit.length > 0) {
        url.searchParams.set('limit', args.limit);
    }
    url.searchParams.set('secret', secret);

    const response = await fetch(url, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'x-cron-secret': secret,
        },
    });

    const body = await response.json().catch(() => ({}));

    if (!response.ok) {
        throw new Error(body.error || `Cron publish failed with status ${response.status}`);
    }

    console.log(
        JSON.stringify(
            {
                success: true,
                ...body,
            },
            null,
            2
        )
    );
}

main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
});

export {};
