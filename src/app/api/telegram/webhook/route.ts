import { NextRequest, NextResponse } from 'next/server';
import { handleTelegramUpdate, type TelegramUpdate } from '@/lib/telegram-bot';

export const runtime = 'nodejs';

function isAuthorizedTelegramRequest(request: NextRequest) {
    const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
    if (!secret) return true;

    const provided = request.headers.get('x-telegram-bot-api-secret-token');
    return provided === secret;
}

export async function GET() {
    return NextResponse.json({ ok: true });
}

export async function POST(request: NextRequest) {
    try {
        if (!isAuthorizedTelegramRequest(request)) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const update = (await request.json()) as TelegramUpdate;
        const result = await handleTelegramUpdate(update, {
            appBaseUrl: new URL(request.url).origin,
            botToken: process.env.TELEGRAM_BOT_TOKEN,
        });

        return NextResponse.json(result);
    } catch (error) {
        console.error('Error handling Telegram webhook:', error);
        return NextResponse.json(
            { error: error instanceof Error ? error.message : 'Failed to process Telegram update' },
            { status: 500 }
        );
    }
}
