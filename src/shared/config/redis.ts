import { createClient } from 'redis';
import dotenv from 'dotenv';
import { createLogger, serializeError } from '../logger';

const log = createLogger('redis');

dotenv.config();

const isEnabled = process.env.REDIS_ENABLED !== 'false';
const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379';
const connectTimeoutMs = Number(process.env.REDIS_CONNECT_TIMEOUT_MS) || 5000;

const isTestEnv = process.env.NODE_ENV === 'test' || process.argv.some((arg) => arg.includes('test') || arg.includes('spec'));

let isReady = false;
let clientInstance: any = null;

if (!isTestEnv) {
    clientInstance = createClient({
        url: redisUrl,
        socket: {
            connectTimeout: connectTimeoutMs,
            reconnectStrategy: (retries: number) => {
                return Math.min(retries * 100, 3000);
            }
        }
    });

    clientInstance.on('connect', () => {
        log.debug('Redis connecting');
    });

    clientInstance.on('ready', () => {
        isReady = true;
        log.info('Redis client ready');
    });

    clientInstance.on('error', (err: any) => {
        isReady = false;
        log.error({ err: serializeError(err) }, 'Redis client error');
    });

    clientInstance.on('reconnecting', () => {
        isReady = false;
        log.warn('Redis reconnecting');
    });

    clientInstance.on('end', () => {
        isReady = false;
        log.debug('Redis connection closed');
    });

    // Non-blocking connection lúc khởi động
    if (isEnabled) {
        (async () => {
            try {
                if (!clientInstance.isOpen) {
                    await clientInstance.connect();
                }
            } catch (error: any) {
                isReady = false;
                log.error({ err: serializeError(error) }, 'Redis startup connection failed; falling back to DB');
            }
        })();
    } else {
        log.info('Redis disabled (REDIS_ENABLED=false); running with DB/memory fallback');
    }
}

/**
 * Kiểm tra trạng thái sẵn sàng của Redis
 */
export function isRedisReady(): boolean {
    if (clientInstance && typeof clientInstance.isReady === 'boolean') {
        return isReady && clientInstance.isReady;
    }
    return isReady;
}

/**
 * Test Hooks: Cho phép inject StatefulFakeRedis hoặc toggle trạng thái ready trong Unit Test
 */
export function __setRedisReadyForTest(ready: boolean): void {
    isReady = ready;
}

export function __setRedisClientForTest(client: any): void {
    clientInstance = client;
}

// Proxy wrapper để mọi module import redisClient đều trỏ động tới clientInstance
const redisClientProxy: any = new Proxy({} as any, {
    get(_target, prop) {
        if (!clientInstance) {
            // Safe fallback dummy function nếu có caller gọi trực tiếp phương thức mà không kiểm tra isRedisReady
            return async () => undefined;
        }
        const val = clientInstance[prop];
        if (typeof val === 'function') {
            return val.bind(clientInstance);
        }
        return val;
    },
    set(_target, prop, value) {
        if (clientInstance) {
            clientInstance[prop] = value;
        }
        return true;
    }
});

export default redisClientProxy;
