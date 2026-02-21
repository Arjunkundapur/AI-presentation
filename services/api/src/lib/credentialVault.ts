import crypto from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;
const TAG_LENGTH = 16;

export class CredentialVault {
    private key: Buffer;

    constructor() {
        const keyHex = process.env.DECKFORGE_CREDENTIAL_KEY;
        if (!keyHex || keyHex.length !== 64) {
            throw new Error(
                'DECKFORGE_CREDENTIAL_KEY must be a 64-character hex string (32 bytes). ' +
                "Generate with: node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\"",
            );
        }
        this.key = Buffer.from(keyHex, 'hex');
    }

    encrypt(credentials: Record<string, string>): string {
        const plaintext = JSON.stringify(credentials);
        const iv = crypto.randomBytes(IV_LENGTH);
        const cipher = crypto.createCipheriv(ALGORITHM, this.key, iv);
        const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
        const authTag = cipher.getAuthTag();
        const packed = Buffer.concat([iv, encrypted, authTag]);
        return packed.toString('base64');
    }

    decrypt(encryptedBase64: string): Record<string, string> {
        const packed = Buffer.from(encryptedBase64, 'base64');
        const iv = packed.subarray(0, IV_LENGTH);
        const authTag = packed.subarray(packed.length - TAG_LENGTH);
        const ciphertext = packed.subarray(IV_LENGTH, packed.length - TAG_LENGTH);
        const decipher = crypto.createDecipheriv(ALGORITHM, this.key, iv);
        decipher.setAuthTag(authTag);
        const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
        return JSON.parse(decrypted.toString('utf8'));
    }
}
