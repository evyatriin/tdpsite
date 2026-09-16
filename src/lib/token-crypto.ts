import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

const TOKEN_ALGORITHM = 'aes-256-gcm';

function getTokenEncryptionSecret() {
    const secret = process.env.NEXTAUTH_SECRET || process.env.AUTH_SECRET || process.env.META_APP_SECRET;

    if (!secret) {
        throw new Error('NEXTAUTH_SECRET, AUTH_SECRET, or META_APP_SECRET is required for token encryption');
    }

    return secret;
}

function getTokenEncryptionKey() {
    return createHash('sha256').update(getTokenEncryptionSecret()).digest();
}

export function encryptMetaAccessToken(token: string) {
    const normalizedToken = token.trim();

    if (!normalizedToken) {
        throw new Error('Cannot encrypt an empty Meta access token');
    }

    const iv = randomBytes(12);
    const cipher = createCipheriv(TOKEN_ALGORITHM, getTokenEncryptionKey(), iv);
    const encrypted = Buffer.concat([cipher.update(normalizedToken, 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();

    return `${iv.toString('base64url')}.${authTag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function decryptMetaAccessToken(payload: string) {
    const [ivPart, authTagPart, encryptedPart] = payload.split('.');

    if (!ivPart || !authTagPart || !encryptedPart) {
        throw new Error('Stored Meta access token is not in a valid encrypted format');
    }

    const decipher = createDecipheriv(
        TOKEN_ALGORITHM,
        getTokenEncryptionKey(),
        Buffer.from(ivPart, 'base64url')
    );
    decipher.setAuthTag(Buffer.from(authTagPart, 'base64url'));

    const decrypted = Buffer.concat([
        decipher.update(Buffer.from(encryptedPart, 'base64url')),
        decipher.final(),
    ]);

    return decrypted.toString('utf8');
}
