// @ts-check

/**
 * @import { Knex } from "knex"
 */

/**
 * The v1 schema used to create chunks and pending_chunks with a primary key
 * on id, the initial migration creates them without one. Add the primary key
 * where it is missing, e.g. in databases set up by these migrations alone.
 *
 * @param { Knex } knex
 * @returns { Promise<void> }
 */
export const up = async function (knex) {
  for (const table of ['chunks', 'pending_chunks']) {
    await knex.raw(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint
          WHERE conrelid = '${table}'::regclass AND contype = 'p'
        ) THEN
          ALTER TABLE ${table} ADD PRIMARY KEY (id);
        END IF;
      END
      $$
    `)
  }
}

/**
 * Keep the primary keys: most databases had them before this migration.
 *
 * @param { Knex } knex
 * @returns { Promise<void> }
 */
export const down = async function (knex) {}
