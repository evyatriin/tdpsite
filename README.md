This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.

## Test Without Supabase

If Supabase is unavailable, you have two ways to keep testing:

1. Login-only bypass for quick UI testing:

```bash
AUTH_BYPASS=true
AUTH_BYPASS_MOBILE=9999900001
AUTH_BYPASS_PASSWORD=demo123
```

Then sign in with `9999900001 / demo123`.

2. Full local backend with Postgres:

```bash
docker compose up -d db
```

Set `DATABASE_URL` and `DIRECT_URL` to:

```bash
postgresql://tdp:tdp@localhost:5432/tdpsite
```

Then run:

```bash
npm run db:push
npm run db:seed
```

That gives you the seeded demo admin account and sample district data, so the submission, Telegram, and publish flow can run without Supabase.

## Bot, Meta, and Cron

- Submit district posts from your bot with `npm run bot:submit -- --json '{"title":"..."}'`
- Or point your bot code at `postBotSubmission(...)` in [src/lib/bot-client.ts](/Users/kk/apps/tdpsite/src/lib/bot-client.ts)
- Manage Facebook Page credentials in the admin panel at `/admin/social-accounts`
- Run queued publish jobs with `npm run cron:publish -- --secret "$PUBLISH_CRON_SECRET"`
- Run hourly Meta token health checks with `npm run cron:meta-token-health -- --secret "$META_TOKEN_CRON_SECRET"`
- If `META_TOKEN_CRON_SECRET` is not set, the token-health endpoint falls back to `PUBLISH_CRON_SECRET`
- The publish endpoint also accepts `POST /api/cron/publish-jobs` with the `x-cron-secret` header, or `?secret=...` for schedulers that only support URL secrets
- The token-health endpoint accepts `POST /api/cron/meta-token-health` with the same header or query-secret pattern
- OAuth page connections now store the long-lived parent token securely, track expiry, and re-sync page tokens during the hourly health run

## Telegram Bot

### Broadcast relay (Telegram groups + Facebook)

Approved senders message the bot privately; each message (text, or a photo/video with caption) is copied into every configured group and posted to the connected Facebook page(s). The bot replies with where it was posted.

1. Create a bot with @BotFather and put its token in `.env.local` as `TELEGRAM_BOT_TOKEN`.
2. Add the bot to each target group (for channels, make it an admin with "Post messages").
3. Start the app (`npm run dev`) and, in another terminal, the local poller: `npm run telegram:poll` — no public URL needed.
4. Send `/id` to the bot privately (your user ID) and inside each group (the group's chat ID).
5. Set `TELEGRAM_BROADCAST_SENDER_IDS` and `TELEGRAM_BROADCAST_CHAT_IDS` in `.env.local`, then restart both processes.
6. For Facebook, set `META_PAGE_ID` and `META_PAGE_ACCESS_TOKEN` (or connect pages in `/admin/social-accounts`). Set `TELEGRAM_BROADCAST_FACEBOOK=false` to post to Telegram only.

The poller also runs due Facebook publish jobs every minute, so posts spaced out by the safety limits (`PUBLISH_ACCOUNT_COOLDOWN_MINUTES`, default 20) still go out. If the bot has a production webhook set, the poller refuses to start; `--deleteWebhook` removes it (the deployed bot then stops receiving messages until the webhook is set again).

### Structured submissions (webhook)

- Point Telegram webhook traffic at `POST /api/telegram/webhook`
- Set the webhook with `npm run telegram:set-webhook -- --baseUrl "https://your-domain.com" --secret "$TELEGRAM_WEBHOOK_SECRET"`
- Or pass the full webhook URL with `--url`
- Use `/help` in Telegram to get the guided submission format
- Use `/submit` to send a post, then include the fields below in the same message or caption
- You can attach one photo or video to the same `/submit` message, and the bot will store it with the submission
- Incoming messages should use a simple format, for example:

```text
/submit
District: Guntur
Title: Local update headline
Body: Full post text goes here
State: Andhra Pradesh
Contact Name: Example Name
Contact Mobile: 9999999999
Tags: welfare, village
```

- The bot will parse the message, upload any attached photo/video into storage, forward everything into `/api/submissions`, and reply in Telegram with the created submission status
