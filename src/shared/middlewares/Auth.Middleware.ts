import { Request, Response, NextFunction } from "express";
import passport from "passport";
import { createLogger } from "../logger";

const log = createLogger("auth-middleware");

export interface AuthRequest extends Request {
    user?: {
        id: string;      // Account ID
        userId?: string;  // User ID (from Users entity)
        role: string;
        username?: string;
        clientType?: "mobile" | "web";
    };
}


export const authMiddleware = (req: any, res: Response, next: NextFunction) => {
    passport.authenticate("jwt", { session: false }, (err: any, user: any, info: any) => {
        if (err) {
            return next(err);
        }
        if (!user) {
            return res.status(401).json({ message: "Không có quyền truy cập. Vui lòng đăng nhập." });
        }
        req.user = user;

        const isSseStream = req.method === "GET" && String(req.originalUrl || "").split("?")[0] === "/api/notifications/stream";
        const isIntegrityBypassed = process.env.BYPASS_CLIENT_INTEGRITY === "true";

        // Chặn non-browser client dùng token cấp cho Mobile nhưng giả mạo header Origin để vượt HMAC
        if (
            user.clientType === "mobile" &&
            !isSseStream &&
            !isIntegrityBypassed &&
            req.clientIntegrity?.type !== "mobile"
        ) {
            log.warn({
                code: "MOBILE_SIGNATURE_REQUIRED",
                userId: user.userId || user.id,
                ip: req.ip || null,
                path: (req.originalUrl || "").split("?")[0],
            }, "Blocked mobile token without device signature");
            return res.status(401).json({
                code: "MOBILE_SIGNATURE_REQUIRED",
                message: "Phiên đăng nhập di động yêu cầu chữ ký toàn vẹn thiết bị hợp lệ."
            });
        }

        // Đối chiếu tính toàn vẹn: Khóa phiên ký số trên thiết bị di động phải khớp với danh tính tài khoản trong JWT
        if (req.clientIntegrity?.type === "mobile" && req.clientIntegrity.userId) {
            const tokenUserId = user.userId || user.id;
            const tokenAccountId = user.id;
            if (req.clientIntegrity.userId !== tokenUserId && req.clientIntegrity.userId !== tokenAccountId) {
                log.warn({
                    code: "INTEGRITY_USER_MISMATCH",
                    userId: tokenUserId,
                    ip: req.ip || null,
                    path: (req.originalUrl || "").split("?")[0],
                }, "Blocked mismatched device signing key");
                return res.status(401).json({
                    code: "INTEGRITY_USER_MISMATCH",
                    message: "Chữ ký bảo mật thiết bị không khớp với danh tính tài khoản đăng nhập."
                });
            }
        }

        next();
    })(req, res, next);
};
