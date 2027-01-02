import pino from "pino";

const isProd = process.env.NODE_ENV === "production";
const usePretty = !isProd && process.env.LOG_PRETTY !== "false";

export const logger = pino({
    level: process.env.LOG_LEVEL || (isProd ? "info" : "debug"),
    base: { service: "erp-backend" },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: {
        paths: [
            "req.headers.authorization",
            "req.headers.cookie",
            "headers.authorization",
            "headers.cookie",
            "*.password",
            "*.token",
            "*.accessToken",
            "*.refreshToken",
            "*.apiKey",
            "*.apiSecret",
            "*.secret",
            "password",
            "token",
            "apiKey",
            "apiSecret",
            "secret",
        ],
        censor: "[REDACTED]",
    },
    ...(usePretty
        ? {
              transport: {
                  target: "pino-pretty",
                  options: {
                      colorize: true,
                      translateTime: "SYS:standard",
                      ignore: "pid,hostname",
                  },
              },
          }
        : {}),
});

export function createLogger(moduleName: string) {
    return logger.child({ module: moduleName });
}

export function maskToken(token?: string | null): string {
    if (!token) return "[empty]";
    if (token.length > 10) {
        return `${token.slice(0, 6)}...${token.slice(-4)}`;
    }
    return "***";
}

export interface SerializedError {
    name?: string;
    message: string;
    status?: number;
    statusCode?: number;
    code?: string | number;
    upstreamStatus?: number;
    stack?: string;
}

export function serializeError(err: unknown): SerializedError {
    if (err instanceof Error) {
        const anyErr = err as any;
        const result: SerializedError = {
            name: err.name,
            message: err.message || "Unknown error",
        };
        if (typeof anyErr.status === "number") result.status = anyErr.status;
        if (typeof anyErr.statusCode === "number") result.statusCode = anyErr.statusCode;
        if (anyErr.code !== undefined) result.code = anyErr.code;
        if (typeof anyErr.response?.status === "number") {
            result.upstreamStatus = anyErr.response.status;
        }
        if (err.stack) {
            result.stack = err.stack;
        }
        return result;
    }

    if (typeof err === "object" && err !== null) {
        const anyErr = err as any;
        return {
            name: typeof anyErr.name === "string" ? anyErr.name : undefined,
            message: typeof anyErr.message === "string" ? anyErr.message : String(err),
            status: typeof anyErr.status === "number" ? anyErr.status : undefined,
            statusCode: typeof anyErr.statusCode === "number" ? anyErr.statusCode : undefined,
            code: anyErr.code,
            upstreamStatus: typeof anyErr.response?.status === "number" ? anyErr.response.status : undefined,
        };
    }

    return { message: String(err) };
}
