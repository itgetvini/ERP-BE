import { AppDataSource } from "../../../data-source";
import { Accounts, UserRole } from "../entities/Account.entity";
import { Users } from "../../user/entities/User.entity";
import { RefreshSessions } from "../../auth/entities/RefreshSession.entity";
import { encrypt } from "../../../shared/helpers/helpers";
import { validatePasswordStrength } from "../../../shared/helpers/PasswordPolicy.helper";
import { DeviceKeyService } from "../../../shared/services/DeviceKey.service";
import { disconnectUserSockets } from "../../../socket";
import { IsNull } from "typeorm";
import { assertAccountIdentifiersAvailable } from "./AccountIdentifier";

type AccountActor = { id?: string; userId?: string; role?: string };

const forbiddenError = (message: string) => Object.assign(new Error(message), { statusCode: 403 });
const badRequestError = (message: string) => Object.assign(new Error(message), { statusCode: 400 });
const notFoundError = (message: string) => Object.assign(new Error(message), { statusCode: 404 });

export class AccountService {
    private accountRepository = AppDataSource.getRepository(Accounts);
    private userRepository = AppDataSource.getRepository(Users);

    async getAllAccounts() {
        return await this.accountRepository.find({
            where: { isActive: true },
            relations: ["user"],
            order: { createdAt: "DESC" }
        });
    }

    async getAccountById(id: string) {
        const account = await this.accountRepository.findOne({
            where: { id },
            relations: ["user"]
        });

        if (!account) {
            throw new Error("Không tìm thấy tài khoản");
        }

        return account;
    }

    async updateAccount(id: string, data: any, actor?: AccountActor) {
        const account = await this.accountRepository.findOne({
            where: { id },
            relations: ["user"]
        });

        if (!account) {
            throw new Error("Không tìm thấy tài khoản");
        }

        const { username, email, role, fullName, phoneNumber, birthday, isActive } = data;
        const isSelf = Boolean(actor && (actor.id === account.id || (actor.userId && actor.userId === account.userId)));

        if (account.role === UserRole.ADMIN && actor?.role !== UserRole.ADMIN) {
            throw forbiddenError("Chỉ ADMIN mới có quyền chỉnh sửa tài khoản ADMIN");
        }
        if (role !== undefined && role !== account.role) {
            if (actor?.role !== UserRole.ADMIN) {
                throw forbiddenError("Chỉ ADMIN mới có quyền thay đổi vai trò tài khoản");
            }
            if (isSelf) {
                throw forbiddenError("Không thể tự thay đổi vai trò của chính mình");
            }
        }
        if (isActive === false && isSelf) {
            throw forbiddenError("Không thể tự vô hiệu hóa tài khoản của chính mình");
        }

        const identifiers = {
            id: account.id,
            username: username === account.username ? undefined : username,
            email: email === account.email ? undefined : email
        };

        // Update Account fields
        if (username !== undefined) account.username = username;
        if (email !== undefined) account.email = email;
        if (role !== undefined) account.role = role;
        if (isActive !== undefined) account.isActive = isActive;

        // Update linked User fields if they exist
        await AppDataSource.transaction(async (transactionalEntityManager) => {
            await assertAccountIdentifiersAvailable(transactionalEntityManager, identifiers);
            if (account.user) {
                if (fullName !== undefined) account.user.fullName = fullName;
                if (phoneNumber !== undefined) account.user.phoneNumber = phoneNumber;
                if (birthday !== undefined) account.user.birthday = birthday || null;
                await transactionalEntityManager.save(account.user);
            }
            await transactionalEntityManager.save(account);
            if (isActive === false) {
                await transactionalEntityManager.getRepository(RefreshSessions).update(
                    { accountId: account.id, revokedAt: IsNull() },
                    { revokedAt: new Date() }
                );
            }
        });

        if (isActive === false) {
            const targetUserId = account.user?.id || account.userId;
            await DeviceKeyService.revokeAllForUser(targetUserId);
            disconnectUserSockets(targetUserId);
        }

        return "Cập nhật tài khoản thành công";
    }

    async softDeleteAccount(id: string, actor?: AccountActor) {
        const account = await this.accountRepository.findOne({ where: { id } });

        if (!account) {
            throw new Error("Không tìm thấy tài khoản");
        }

        const isSelf = Boolean(actor && (actor.id === account.id || (actor.userId && actor.userId === account.userId)));
        if (isSelf) {
            throw forbiddenError("Không thể tự vô hiệu hóa tài khoản của chính mình");
        }
        if (account.role === UserRole.ADMIN && actor?.role !== UserRole.ADMIN) {
            throw forbiddenError("Chỉ ADMIN mới có quyền vô hiệu hóa tài khoản ADMIN");
        }

        account.isActive = false;
        await this.accountRepository.save(account);

        // Thu hồi toàn bộ Refresh Sessions đang hoạt động của tài khoản bị vô hiệu hóa
        await AppDataSource.getRepository(RefreshSessions).update(
            { accountId: id, revokedAt: IsNull() },
            { revokedAt: new Date() }
        );
        await DeviceKeyService.revokeAllForUser(account.userId);
        disconnectUserSockets(account.userId);

        return account;
    }

    async resetPassword(id: string, newPassword: string, actor?: AccountActor, ipAddress?: string) {
        const account = await this.accountRepository.findOne({ where: { id } });

        if (!account) {
            throw notFoundError("Không tìm thấy tài khoản");
        }

        if (actor?.role !== UserRole.ADMIN) {
            throw forbiddenError("Chỉ ADMIN mới có quyền đặt lại mật khẩu nhân sự");
        }

        const isSelf = Boolean(actor && (actor.id === account.id || (actor.userId && actor.userId === account.userId)));
        if (isSelf) {
            throw badRequestError("Không thể tự đặt lại mật khẩu của chính mình tại đây. Vui lòng dùng chức năng đổi mật khẩu cá nhân.");
        }

        validatePasswordStrength(newPassword);
        const hashedPassword = await encrypt.encryptPassword(newPassword);
        account.password = hashedPassword;
        await this.accountRepository.save(account);

        // Thu hồi toàn bộ Refresh Sessions cũ để kẻ tấn công không thể tiếp tục dùng token
        await AppDataSource.getRepository(RefreshSessions).update(
            { accountId: id, revokedAt: IsNull() },
            { revokedAt: new Date() }
        );
        await DeviceKeyService.revokeAllForUser(account.userId);
        disconnectUserSockets(account.userId);

        console.info(
            "[AUDIT] RESET_PASSWORD",
            JSON.stringify({
                action: "RESET_PASSWORD",
                actorId: actor?.id ?? null,
                actorUserId: actor?.userId ?? null,
                targetAccountId: account.id,
                targetUserId: account.userId ?? null,
                ipAddress: ipAddress ?? null,
                timestamp: new Date().toISOString()
            })
        );

        return account;
    }
}
