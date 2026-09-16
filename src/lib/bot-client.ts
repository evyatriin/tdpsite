import type { BotSubmissionInput } from '../types';

export interface BotSubmissionResponse {
    success: boolean;
    submission?: {
        id: string;
        title: string;
        district: string;
        status: string;
    };
    error?: string;
}

export async function postBotSubmission(
    payload: BotSubmissionInput,
    options?: {
        baseUrl?: string;
        token?: string;
    }
): Promise<BotSubmissionResponse> {
    const baseUrl = options?.baseUrl || process.env.BOT_API_BASE_URL || process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';
    const token = options?.token || process.env.BOT_SUBMISSION_TOKEN;

    if (!token) {
        throw new Error('BOT_SUBMISSION_TOKEN is not configured');
    }

    const response = await fetch(`${baseUrl.replace(/\/$/, '')}/api/submissions`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'x-bot-token': token,
        },
        body: JSON.stringify(payload),
    });

    const data = (await response.json().catch(() => ({}))) as BotSubmissionResponse;

    if (!response.ok) {
        throw new Error(data.error || 'Failed to post submission');
    }

    return data;
}
