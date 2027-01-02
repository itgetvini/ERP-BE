import cron from 'node-cron';
import { AppDataSource } from '../../data-source';
import { Tasks } from '../../modules/task/entities/Task.entity';
import { TaskStatus } from '../entities/Enums';
import { Debts, DebtStatus } from '../../modules/debt/entities/Debt.entity';
import { Accounts } from '../../modules/account/entities/Account.entity';
import { Projects, ProjectStatus } from '../../modules/project/entities/Project.entity';
import { ProjectPauseService } from '../../modules/project/services/ProjectPause.Service';
import { VinicoinTransactions, VinicoinTransactionType } from '../../modules/vinicoin/entities/VinicoinTransaction.entity';
import { LessThan, MoreThan, In } from 'typeorm';
import { ulid } from 'ulid';
import { ChatMessages } from '../../modules/chat-room/entities/ChatMessage.entity';
import { destroyCloudinaryAsset, parseCloudinaryAssetInfo } from './cloudinary.helper';
import { createLogger, serializeError } from '../logger';

const log = createLogger('cron');

export class CronHelper {
    /**
     * Initializes all cron jobs for the application.
     */
    static init() {
        /**
         * Task Status Expiry Job
         * Runs every 30 minutes to check for tasks that have passed their deadline.
         */
        cron.schedule('*/30 * * * *', async () => {
            log.debug('Checking for overdue tasks');
            try {
                const taskRepository = AppDataSource.getRepository(Tasks);
                const now = new Date();

                const activeStatuses = [
                    TaskStatus.PENDING,
                    TaskStatus.NOT_STARTED,
                    TaskStatus.DOING,
                    TaskStatus.REWORKING,
                    TaskStatus.AWAITING_PRICING,
                    TaskStatus.AWAITING_SUPPORT,
                    TaskStatus.SUPPORT_PENDING
                ];

                const result = await taskRepository.update(
                    {
                        status: In(activeStatuses),
                        plannedEndDate: LessThan(now)
                    },
                    {
                        status: TaskStatus.OVERDUE
                    }
                );

                if (result.affected && result.affected > 0) {
                    log.info({ updated: result.affected }, 'Updated overdue tasks');
                }
            } catch (error) {
                log.error({ err: serializeError(error) }, 'Error in overdue tasks check');
            }
        });

        /**
         * Debt Status Expiry Job
         * Runs every hour to check for unpaid debts that have passed their due date.
         */
        cron.schedule('0 * * * *', async () => {
            log.debug('Checking for overdue debts');
            try {
                const debtRepository = AppDataSource.getRepository(Debts);
                const now = new Date();

                // ⚠️ KHÔNG thêm DebtStatus.LOCKED vào danh sách này.
                // Debt LOCKED thuộc dự án đã đóng — không bao giờ được tự chuyển sang OVERDUE.
                const activeDebtStatuses = [
                    DebtStatus.UNPAID,
                    DebtStatus.PARTIAL
                ];

                const result = await debtRepository.update(
                    {
                        status: In(activeDebtStatuses),
                        dueDate: LessThan(now)
                    },
                    {
                        status: DebtStatus.OVERDUE
                    }
                );

                if (result.affected && result.affected > 0) {
                    log.info({ updated: result.affected }, 'Updated overdue debts');
                }
            } catch (error) {
                log.error({ err: serializeError(error) }, 'Error in overdue debts check');
            }
        });

        /**
         * Monthly Vinicoin Reset Job
         * Runs at 0:00 on the 1st day of every month.
         * Transfers available vinicoins to withdrawn total and resets available to 0.
         */
        cron.schedule('0 0 1 * *', async () => {
            log.debug('Monthly Vinicoin reset started');
            try {
                const accountRepository = AppDataSource.getRepository(Accounts);
                const periodParts = new Intl.DateTimeFormat('en-US', {
                    timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit'
                }).formatToParts(new Date());
                const year = periodParts.find(part => part.type === 'year')?.value;
                const month = periodParts.find(part => part.type === 'month')?.value;
                const period = `${year}-${month}`;

                const accountsToReset = await accountRepository.find({
                    select: { id: true },
                    where: { vinicoin: MoreThan(0) }
                });

                if (accountsToReset.length === 0) {
                    log.debug('No accounts with available vinicoin to reset');
                    return;
                }

                let processedCount = 0;
                for (const candidate of accountsToReset) {
                    const processed = await AppDataSource.transaction(async (manager) => {
                        const account = await manager.createQueryBuilder(Accounts, 'account')
                            .where('account.id = :accountId', { accountId: candidate.id })
                            .setLock('pessimistic_write')
                            .getOne();
                        const amountToWithdraw = Number(account?.vinicoin || 0);
                        if (!account || amountToWithdraw <= 0) return false;

                        const insertResult = await manager.createQueryBuilder()
                            .insert()
                            .into(VinicoinTransactions)
                            .values({
                                id: ulid(),
                                amount: amountToWithdraw,
                                account: { id: account.id } as Accounts,
                                type: VinicoinTransactionType.MONTHLY_WITHDRAWAL,
                                idempotencyKey: `MONTHLY_WITHDRAWAL:${account.id}:${period}`,
                                description: `Tự động rút Vinicoin định kỳ tháng ${period}`
                            })
                            .orIgnore()
                            .returning(['id'])
                            .execute();
                        if (!Array.isArray(insertResult.raw) || insertResult.raw.length === 0) return false;

                        await manager.increment(Accounts, { id: account.id }, 'vinicoinWithdrawn', amountToWithdraw);
                        await manager.update(Accounts, { id: account.id }, { vinicoin: 0 });
                        return true;
                    });
                    if (processed) processedCount += 1;
                }

                log.info({ processedCount }, 'Monthly Vinicoin reset completed');
            } catch (error) {
                log.error({ err: serializeError(error) }, 'Error in monthly Vinicoin reset');
            }
        }, { timezone: 'Asia/Ho_Chi_Minh' });

        /**
         * Project Auto-Close Job (D+37)
         * Chạy mỗi giờ: dự án đang tạm dừng quá 37 ngày → FORCE ĐÓNG (không qua duyệt).
         *
         * Idempotent: `forceCloseForCron` tự bỏ qua nếu dự án đã resume/đã đóng.
         */
        cron.schedule('0 * * * *', async () => {
            log.debug('Checking for projects to force-close');
            try {
                const projectRepository = AppDataSource.getRepository(Projects);
                const dueProjects = await projectRepository.find({
                    where: {
                        status: ProjectStatus.ON_HOLD,
                        autoAcceptAt: LessThan(new Date())
                    },
                    select: { id: true, name: true }
                });

                if (dueProjects.length === 0) return;

                const pauseService = new ProjectPauseService();
                let closedCount = 0;
                for (const project of dueProjects) {
                    try {
                        const result = await pauseService.forceCloseForCron(project.id);
                        if (result) closedCount += 1;
                    } catch (error) {
                        log.error({ projectId: project.id, err: serializeError(error) }, 'Error force-closing project');
                    }
                }
                log.info({ closedCount, total: dueProjects.length }, 'Force-closed projects');
            } catch (error) {
                log.error({ err: serializeError(error) }, 'Error in project auto-close job');
            }
        }, { timezone: 'Asia/Ho_Chi_Minh' });

        /**
         * Project Close Reminder Job
         * Chạy 09:00 sáng giờ VN mỗi ngày: nhắc nhở trong 7 ngày cuối trước D+37.
         *
         * Người nhận: PM + BD phụ trách HĐ + BOD + ADMIN.
         * Chống gửi lặp bằng `Projects.lastReminderDate`.
         */
        cron.schedule('0 9 * * *', async () => {
            log.debug('Sending project close reminders');
            try {
                const pauseService = new ProjectPauseService();
                const sent = await pauseService.sendDailyReminders();
                if (sent > 0) {
                    log.info({ sent }, 'Sent project close reminders');
                }
            } catch (error) {
                log.error({ err: serializeError(error) }, 'Error in project close reminder job');
            }
        }, { timezone: 'Asia/Ho_Chi_Minh' });

        /**
         * Recalled Chat Attachments 30-Day Purge Job
         * Runs daily at 02:30 AM to permanently delete expired attachments from Cloudinary.
         */
        cron.schedule('30 2 * * *', async () => {
            log.debug('Running daily purge of 30-day recalled chat attachments');
            await CronHelper.purgeExpiredRecalledChatAttachments();
        }, { timezone: 'Asia/Ho_Chi_Minh' });

        log.info('Cron service initialized');
    }

    /**
     * Manual trigger for testing or one-off cleanup
     */
    static async checkNow() {
        log.info('Manual trigger: Checking for overdue tasks');
        const taskRepository = AppDataSource.getRepository(Tasks);
        const now = new Date();
        const activeStatuses = [
            TaskStatus.PENDING,
            TaskStatus.NOT_STARTED,
            TaskStatus.DOING,
            TaskStatus.REWORKING,
            TaskStatus.AWAITING_PRICING,
            TaskStatus.AWAITING_SUPPORT,
            TaskStatus.SUPPORT_PENDING
        ];

        const result = await taskRepository.update(
            {
                status: In(activeStatuses),
                plannedEndDate: LessThan(now)
            },
            {
                status: TaskStatus.OVERDUE
            }
        );

        // Debt check
        const debtRepository = AppDataSource.getRepository(Debts);
        const activeDebtStatuses = [DebtStatus.UNPAID, DebtStatus.PARTIAL];
        const debtResult = await debtRepository.update(
            {
                status: In(activeDebtStatuses),
                dueDate: LessThan(now)
            },
            {
                status: DebtStatus.OVERDUE
            }
        );

        log.info({ tasksUpdated: result.affected || 0, debtsUpdated: debtResult.affected || 0 }, 'Manual cron check completed');

        // Project auto-close + reminder (tính năng tạm dừng dự án)
        let closedProjects = 0;
        let remindersSent = 0;
        try {
            const pauseService = new ProjectPauseService();
            const projectRepository = AppDataSource.getRepository(Projects);
            const dueProjects = await projectRepository.find({
                where: {
                    status: ProjectStatus.ON_HOLD,
                    autoAcceptAt: LessThan(now)
                },
                select: { id: true }
            });
            for (const project of dueProjects) {
                const closed = await pauseService.forceCloseForCron(project.id);
                if (closed) closedProjects += 1;
            }
            remindersSent = await pauseService.sendDailyReminders();
        } catch (error) {
            log.error({ err: serializeError(error) }, 'Manual check error in project pause jobs');
        }

        log.info({ closedProjects, remindersSent }, 'Manual project pause check completed');
        
        // Also run attachment purge during manual check
        await CronHelper.purgeExpiredRecalledChatAttachments();

        return {
            tasks: result.affected || 0,
            debts: debtResult.affected || 0,
            closedProjects,
            remindersSent
        };
    }

    /**
     * Purges chat attachments from Cloudinary for messages recalled more than 30 days ago.
     */
    static async purgeExpiredRecalledChatAttachments() {
        try {
            const messageRepo = AppDataSource.getRepository(ChatMessages);
            const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

            // Tìm các tin nhắn đã thu hồi hơn 30 ngày trước
            const recalledMessages = await messageRepo.find({
                where: {
                    isRecalled: true,
                    recalledAt: LessThan(thirtyDaysAgo)
                }
            });

            let purgedCount = 0;
            for (const msg of recalledMessages) {
                const archived = msg.systemMetadata?.archivedAttachments;
                if (archived && Array.isArray(archived) && archived.length > 0) {
                    for (const att of archived) {
                        if (att.url) {
                            const assetInfo = parseCloudinaryAssetInfo(att.url, att.type);
                            if (assetInfo.publicId) {
                                await destroyCloudinaryAsset(assetInfo.publicId, assetInfo.resourceType);
                                purgedCount++;
                            }
                        }
                    }

                    // Cập nhật metadata đánh dấu đã xóa vĩnh viễn trên Cloudinary
                    msg.systemMetadata = {
                        ...(msg.systemMetadata || {}),
                        archivedAttachments: [],
                        purgedFromCloudinaryAt: new Date().toISOString()
                    };
                    await messageRepo.save(msg);
                }
            }

            if (purgedCount > 0) {
                log.info({ purgedCount }, 'Purged expired recalled attachments from Cloudinary');
            }
        } catch (error) {
            log.error({ err: serializeError(error) }, 'Error purging expired recalled attachments');
        }
    }
}
