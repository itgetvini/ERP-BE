import { Router } from "express";
import { FinanceDocumentController } from "../controllers/FinanceDocument.Controller";
import { roleMiddleware } from "../../../shared/middlewares/Role.Middleware";

const router = Router();
const controller = new FinanceDocumentController();

const financeDocReadRoles = roleMiddleware(["ADMIN", "BOD", "ADMIN_SALE", "PM", "ACCOUNT"]);
const financeDocWriteRoles = roleMiddleware(["ADMIN", "BOD", "ADMIN_SALE"]);

router.get("/contracts/:contractId", financeDocReadRoles, controller.getByContract);
router.post("/acceptance-minutes", financeDocReadRoles, controller.createAcceptanceMinute);
router.post("/vat-invoices", financeDocWriteRoles, controller.createVatInvoice);

export default router;
