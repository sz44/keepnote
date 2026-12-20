import {readFile} from 'node:fs/promises'
import {unstable_splitSqlQuery} from 'wrangler'

export async function applyMigration(db, name) {
  const sql = await readFile('migrations/'+name+'.sql','utf8')
  await db.batch(unstable_splitSqlQuery(sql).map(statement => db.prepare(statement)))
}
