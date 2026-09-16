import { readFile } from 'node:fs/promises';
import { postBotSubmission } from '../src/lib/bot-client';
import type { BotSubmissionInput } from '../src/types';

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

async function readJsonInput(options: CliOptions): Promise<BotSubmissionInput> {
    if (typeof options.input === 'string' && options.input.length > 0) {
        const fileContents = await readFile(options.input, 'utf8');
        return JSON.parse(fileContents) as BotSubmissionInput;
    }

    if (typeof options.json === 'string' && options.json.length > 0) {
        return JSON.parse(options.json) as BotSubmissionInput;
    }

    const payload: BotSubmissionInput = {
        source: typeof options.source === 'string' ? options.source : 'bot',
        title: typeof options.title === 'string' ? options.title : '',
        body: typeof options.body === 'string' ? options.body : '',
        district: typeof options.district === 'string' ? options.district : '',
        state: typeof options.state === 'string' ? options.state : undefined,
        constituency: typeof options.constituency === 'string' ? options.constituency : undefined,
        contactName: typeof options.contactName === 'string' ? options.contactName : undefined,
        contactMobile: typeof options.contactMobile === 'string' ? options.contactMobile : undefined,
        referenceUrl: typeof options.referenceUrl === 'string' ? options.referenceUrl : undefined,
        language: typeof options.language === 'string' ? options.language : 'te',
        priority: typeof options.priority === 'string' ? Number(options.priority) : undefined,
    };

    if (typeof options.metadata === 'string' && options.metadata.length > 0) {
        payload.metadata = JSON.parse(options.metadata) as Record<string, unknown>;
    }

    if (typeof options.tags === 'string' && options.tags.length > 0) {
        payload.tags = options.tags
            .split(',')
            .map((tag) => tag.trim())
            .filter(Boolean);
    }

    return payload;
}

function validatePayload(payload: BotSubmissionInput) {
    const missing: string[] = [];

    if (!payload.title) missing.push('title');
    if (!payload.body) missing.push('body');
    if (!payload.district) missing.push('district');

    if (missing.length > 0) {
        throw new Error(`Missing required field(s): ${missing.join(', ')}`);
    }
}

async function main() {
    const args = parseArgs(process.argv.slice(2));
    const payload = await readJsonInput(args);

    validatePayload(payload);

    const response = await postBotSubmission(payload, {
        baseUrl: typeof args.baseUrl === 'string' ? args.baseUrl : undefined,
        token: typeof args.token === 'string' ? args.token : undefined,
    });

    console.log(
        JSON.stringify(
            {
                success: true,
                submission: response.submission,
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
