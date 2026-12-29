import crypto from 'crypto';
import redisClientProxy from '../config/redis';

const KEY_TTL_SECONDS = 30 * 24 * 3600; // 30 ngày, khớp thời hạn refresh token

export interface DeviceKeyData {
    secret: string;
    userId: string;
}

export class DeviceKeyService {
    /**
     * Cấp khóa phiên mới cho thiết bị khi login hoặc refresh
     */
    static async issue(userId: string): Promise<{ keyId: string; secret: string }> {
        const keyId = crypto.randomUUID();
        const secret = crypto.randomBytes(32).toString('base64');
        await redisClientProxy.set(
            `device:key:${keyId}`,
            JSON.stringify({ secret, userId }),
            { EX: KEY_TTL_SECONDS }
        );
        try {
            const userKeysSet = `device:user-keys:${userId}`;
            await redisClientProxy.sAdd(userKeysSet, keyId);
            await redisClientProxy.expire(userKeysSet, KEY_TTL_SECONDS);
        } catch {}
        return { keyId, secret };
    }

    /**
     * Lấy thông tin khóa phiên theo keyId
     */
    static async get(keyId: string): Promise<DeviceKeyData | null> {
        try {
            const raw = await redisClientProxy.get(`device:key:${keyId}`);
            return raw ? JSON.parse(raw) : null;
        } catch {
            return null;
        }
    }

    /**
     * Thu hồi khóa phiên khi logout hoặc đổi phiên
     */
    static async revoke(keyId: string): Promise<void> {
        if (!keyId) return;
        try {
            const data = await this.get(keyId);
            await redisClientProxy.del(`device:key:${keyId}`);
            if (data?.userId) {
                await redisClientProxy.sRem(`device:user-keys:${data.userId}`, keyId);
            }
        } catch {}
    }

    /**
     * Thu hồi toàn bộ khóa phiên thiết bị của một user khi đổi/reset mật khẩu hoặc khóa tài khoản
     */
    static async revokeAllForUser(userId?: string | null): Promise<void> {
        if (!userId) return;
        try {
            const userKeysSet = `device:user-keys:${userId}`;
            const keyIds: string[] = (await redisClientProxy.sMembers(userKeysSet)) || [];
            for (const keyId of keyIds) {
                await redisClientProxy.del(`device:key:${keyId}`);
            }
            await redisClientProxy.del(userKeysSet);
        } catch {}
    }
}
