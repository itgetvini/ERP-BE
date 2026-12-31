import { MigrationInterface, QueryRunner } from "typeorm";

export class AlterAnnouncementEventColumnsToTimestamptz1767000000000 implements MigrationInterface {
    name = "AlterAnnouncementEventColumnsToTimestamptz1767000000000";

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`
            DO $$
            BEGIN
                IF EXISTS (
                    SELECT 1 FROM information_schema.columns
                    WHERE table_schema = 'public' AND table_name = 'announcements'
                      AND column_name = 'eventStartAt' AND data_type = 'timestamp without time zone'
                ) THEN
                    ALTER TABLE "announcements"
                        ALTER COLUMN "eventStartAt" TYPE timestamptz
                        USING "eventStartAt" AT TIME ZONE 'Asia/Ho_Chi_Minh';
                END IF;

                IF EXISTS (
                    SELECT 1 FROM information_schema.columns
                    WHERE table_schema = 'public' AND table_name = 'announcements'
                      AND column_name = 'eventEndAt' AND data_type = 'timestamp without time zone'
                ) THEN
                    ALTER TABLE "announcements"
                        ALTER COLUMN "eventEndAt" TYPE timestamptz
                        USING "eventEndAt" AT TIME ZONE 'Asia/Ho_Chi_Minh';
                END IF;

                IF EXISTS (
                    SELECT 1 FROM information_schema.columns
                    WHERE table_schema = 'public' AND table_name = 'announcements'
                      AND column_name = 'scheduledAt' AND data_type = 'timestamp without time zone'
                ) THEN
                    ALTER TABLE "announcements"
                        ALTER COLUMN "scheduledAt" TYPE timestamptz
                        USING "scheduledAt" AT TIME ZONE 'Asia/Ho_Chi_Minh';
                END IF;
            END $$;
        `);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`
            ALTER TABLE "announcements"
                ALTER COLUMN "eventStartAt" TYPE timestamp USING "eventStartAt" AT TIME ZONE 'Asia/Ho_Chi_Minh',
                ALTER COLUMN "eventEndAt" TYPE timestamp USING "eventEndAt" AT TIME ZONE 'Asia/Ho_Chi_Minh',
                ALTER COLUMN "scheduledAt" TYPE timestamp USING "scheduledAt" AT TIME ZONE 'Asia/Ho_Chi_Minh';
        `);
    }
}
