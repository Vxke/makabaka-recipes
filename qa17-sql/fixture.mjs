import { PGlite } from '@electric-sql/pglite'
import { readFile } from 'node:fs/promises'

const script = file => readFile(new URL('../cloud/' + file, import.meta.url), 'utf8')
export async function createFixture() {
  const db = new PGlite('memory://')
  async function ownerScript(name) {
    const rows = await db.exec(await script(name))
    return rows.at(-1).rows[0]
  }
  try {
    await db.exec('create role anon nologin; create role authenticated nologin;')
    const keys = await ownerScript('init.sql')
    if (!keys?.admin_token || !keys?.reader_token) throw new Error('Missing administrator or reader key')
    return {
      ...keys,
      db,
      ownerScript,
      async rpc(action, token, payload = null) {
        return db.transaction(async tx => {
          await tx.exec('set local role anon')
          const response = await tx.query('select public.mkbk_sync($1::text,$2::text,$3::jsonb) as result',
            [token,action,payload === null ? null : JSON.stringify(payload)])
          return response.rows[0].result
        })
      },
      close: () => db.close(),
    }
  } catch (e) {
    await db.close()
    throw e
  }
}
