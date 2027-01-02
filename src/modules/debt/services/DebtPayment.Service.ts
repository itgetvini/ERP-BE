import { AppDataSource } from "../../../data-source";
import { EntityManager } from "typeorm";
import { DebtPayments } from "../entities/DebtPayment.entity";
import { Debts, DebtStatus } from "../entities/Debt.entity";
import { PaymentMilestones, MilestoneStatus } from "../../payment-milestone/entities/PaymentMilestone.entity";
import {
    assertDebtNotLocked,
    resolveDebtStatusAfterPayment
} from "../helpers/DebtLock.helper";
import { createLogger } from "../../../shared/logger";

const log = createLogger("debt-payment");

export class DebtPaymentService {
    async create(data: { debtId: string, amount: number, paymentDate: Date, note?: string, attachments?: any[] }) {
        if (!data.debtId) {
            throw new Error("Mã khoản nợ không được để trống");
        }

        const paymentAmount = Number(data.amount);
        if (!Number.isFinite(paymentAmount) || paymentAmount <= 0) {
            throw new Error("Số tiền thanh toán phải lớn hơn 0");
        }

        return await AppDataSource.transaction(async (em) => {
            const debtRepo = em.getRepository(Debts);
            const paymentRepo = em.getRepository(DebtPayments);

            const debt = await debtRepo
                .createQueryBuilder("debt")
                .setLock("pessimistic_write")
                .where("debt.id = :id", { id: data.debtId })
                .getOne();

            if (!debt) throw new Error("Không tìm thấy khoản nợ");

            assertDebtNotLocked(debt);

            const existingPayments = await paymentRepo.find({
                where: { debt: { id: debt.id } }
            });
            const currentPaid = existingPayments.reduce((sum, p) => sum + Number(p.amount || 0), 0);
            const debtAmount = Number(debt.amount || 0);
            const unpaidAmount = Math.max(0, debtAmount - currentPaid);

            if (paymentAmount > unpaidAmount) {
                throw new Error(`Số tiền thanh toán (${paymentAmount.toLocaleString("vi-VN")} đ) không được vượt quá số nợ còn lại (${unpaidAmount.toLocaleString("vi-VN")} đ)`);
            }

            const payment = paymentRepo.create({
                debt,
                amount: paymentAmount,
                paymentDate: data.paymentDate || new Date(),
                note: data.note,
                attachments: data.attachments || null
            });
            const savedPayment = await paymentRepo.save(payment);

            await this.updateDebtStatus(debt.id, em);

            log.info({ audit: "DEBT_PAYMENT_CREATED", paymentId: savedPayment.id, debtId: debt.id, amount: paymentAmount }, "Debt payment recorded");
            return savedPayment;
        });
    }

    async updateDebtStatus(debtId: string, manager?: EntityManager) {
        const debtRepo = manager ? manager.getRepository(Debts) : AppDataSource.getRepository(Debts);
        const milestoneRepo = manager ? manager.getRepository(PaymentMilestones) : AppDataSource.getRepository(PaymentMilestones);

        const debt = await debtRepo.findOne({
            where: { id: debtId },
            relations: ["payments", "milestone"]
        });

        if (!debt) return;

        const totalPaid = (debt.payments || []).reduce((sum, p) => sum + Number(p.amount), 0);
        const debtAmount = Number(debt.amount);

        const newStatus = resolveDebtStatusAfterPayment(debt.status, totalPaid, debtAmount);

        if (newStatus === null) return;

        debt.status = newStatus;
        await debtRepo.save(debt);

        if (newStatus === DebtStatus.PAID && debt.milestone) {
            debt.milestone.status = MilestoneStatus.COMPLETED;
            await milestoneRepo.save(debt.milestone);
        } else if (newStatus !== DebtStatus.PAID && debt.milestone) {
            debt.milestone.status = MilestoneStatus.PENDING;
            await milestoneRepo.save(debt.milestone);
        }
    }

    async delete(id: string) {
        return await AppDataSource.transaction(async (em) => {
            const paymentRepo = em.getRepository(DebtPayments);
            const debtRepo = em.getRepository(Debts);

            const payment = await paymentRepo.findOne({
                where: { id },
                relations: ["debt"]
            });
            if (!payment) throw new Error("Không tìm thấy lượt thanh toán");

            const debtId = payment.debt.id;
            const lockedDebt = await debtRepo
                .createQueryBuilder("debt")
                .setLock("pessimistic_write")
                .where("debt.id = :id", { id: debtId })
                .getOne();
            if (!lockedDebt) throw new Error("Không tìm thấy khoản nợ");

            assertDebtNotLocked(lockedDebt);

            await paymentRepo.remove(payment);
            await this.updateDebtStatus(debtId, em);

            log.info({ audit: "DEBT_PAYMENT_DELETED", paymentId: id, debtId, amount: payment.amount }, "Debt payment deleted");
            return { message: "Xóa lượt thanh toán thành công" };
        });
    }
}
