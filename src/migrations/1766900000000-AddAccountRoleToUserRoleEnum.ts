import { MigrationInterface, QueryRunner } from "typeorm";

export class AddAccountRoleToUserRoleEnum1766900000000 implements MigrationInterface {
    name = "AddAccountRoleToUserRoleEnum1766900000000";

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`
            DO $$
            DECLARE
                enum_type_name text;
            BEGIN
                SELECT t.typname INTO enum_type_name
                FROM pg_attribute a
                JOIN pg_class c ON a.attrelid = c.oid
                JOIN pg_type t ON a.atttypid = t.oid
                WHERE c.relname = 'accounts' AND a.attname = 'role' AND t.typtype = 'e';

                IF enum_type_name IS NOT NULL THEN
                    EXECUTE format('ALTER TYPE %I ADD VALUE IF NOT EXISTS %L', enum_type_name, 'ACCOUNT');
                END IF;
            END $$;
        `);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        // PostgreSQL does not support removing an enum value directly without recreating the type.
    }
}
