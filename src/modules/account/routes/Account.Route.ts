import { Router } from "express";
import { AccountController } from "../controllers/Account.Controller";
import { roleMiddleware } from "../../../shared/middlewares/Role.Middleware";
import { sensitiveLimiter } from "../../../shared/middlewares/RateLimit.Middleware";
import { validationMiddleware } from "../../../shared/middlewares/Validation.Middleware";
import { ResetPasswordDto } from "../dto/ResetPassword.dto";

const router = Router();
const accountController = new AccountController();

router.get("/", roleMiddleware(["ADMIN", "BOD"]), accountController.index);
router.get("/:id", roleMiddleware(["ADMIN", "BOD"]), accountController.show);
router.put("/:id", roleMiddleware(["ADMIN", "BOD"]), accountController.update);
router.put(
    "/:id/reset-password",
    roleMiddleware(["ADMIN"]),
    sensitiveLimiter,
    validationMiddleware(ResetPasswordDto),
    accountController.resetPassword
);
router.delete("/:id", roleMiddleware(["ADMIN", "BOD"]), accountController.delete);

export default router;
