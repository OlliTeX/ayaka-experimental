export const up = async function (knex) {
  await knex.raw(`DROP TABLE IF EXISTS blobs`)
}

export const down = function (knex) {
  // Not reversible
}
