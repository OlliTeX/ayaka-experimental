// @ts-check

/**
 * @import { Knex } from "knex"
 */

/**
 * @param { Knex } knex
 * @returns { Promise<void> }
 */
export const up = async function (knex) {
  await knex.raw(`
    ALTER TABLE chunks
    ADD COLUMN closed BOOLEAN NOT NULL DEFAULT FALSE
  `)
}

/**
 * @param { Knex } knex
 * @returns { Promise<void> }
 */
export const down = async function (knex) {
  await knex.raw(`
    ALTER TABLE chunks
    DROP COLUMN closed
  `)
}
