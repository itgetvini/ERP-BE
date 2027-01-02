import crypto from "crypto";
import { Request, Response, NextFunction } from "express";
import { createLogger } from "../logger";

const httpLogger = createLogger("http");

export const loggingMiddleware = (req: Request, res: Response, next: NextFunction) => {
    const incomingId = req.header("x-request-id")?.trim();
    const requestId = incomingId ? incomingId.slice(0, 128) : crypto.randomUUID();

    (req as any).id = requestId;
    res.setHeader("X-Request-Id", requestId);

    const rawUrl = req.originalUrl || req.url || "";
    const path = rawUrl.split("?")[0];

    if (path === "/health") {
        next();
        return;
    }

    const startNs = process.hrtime.bigint();

    res.on("finish", () => {
        const durationMs = Number(process.hrtime.bigint() - startNs) / 1e6;
        const user = (req as any).user;
        const userId = user?.userId || user?.id || null;
        const ip = req.ip || req.socket?.remoteAddress || null;

        const payload = {
            requestId,
            method: req.method,
            path,
            statusCode: res.statusCode,
            durationMs: Math.round(durationMs * 10) / 10,
            userId,
            ip,
        };

        if (res.statusCode >= 500) {
            httpLogger.error(payload, "HTTP request");
        } else if (res.statusCode >= 400) {
            httpLogger.warn(payload, "HTTP request");
        } else {
            httpLogger.info(payload, "HTTP request");
        }
    });

    next();
};
