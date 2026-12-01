import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { asanaAccount, type AsanaAccount } from '../../shared/asana'
import { asanaTask, type AsanaTask } from '../../shared/domain'

export function openAsanaStore(filename: string) {
  const db = new DatabaseSync(filename, { timeout: 5_000 })
  function transaction<T>(work: () => T): T {
    db.exec('BEGIN IMMEDIATE')
    try {
      const value = work()
      db.exec('COMMIT')
      return value
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  try {
    db.exec('PRAGMA secure_delete = ON; PRAGMA journal_mode = WAL;')
    transaction(() => {
      const version = db.prepare('PRAGMA user_version').get()?.user_version
      if (version === 2) return
      if (version !== 0 && version !== 1) throw new Error('Unsupported Asana cache version')
      if (version === 0) db.exec(`
        CREATE TABLE connection (
          singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
          revision TEXT NOT NULL,
          document TEXT CHECK (json_valid(document))
        ) STRICT;
        INSERT INTO connection VALUES (1, 'initial', NULL);
        CREATE TABLE assigned_tasks (
          scope TEXT NOT NULL,
          id TEXT NOT NULL,
          document TEXT NOT NULL CHECK (json_valid(document)),
          PRIMARY KEY (scope, id)
        ) STRICT;
      `)
      db.exec(`
        DELETE FROM assigned_tasks WHERE json_extract(document, '$.completed') = 1;
        PRAGMA user_version = 2;
      `)
    })
  } catch (error) {
    db.close()
    throw error
  }

  const current = db.prepare('SELECT revision, document FROM connection WHERE singleton = 1')
  const saveConnection = db.prepare('UPDATE connection SET revision = ?, document = ? WHERE singleton = 1')
  const rotateRevision = db.prepare('UPDATE connection SET revision = ? WHERE singleton = 1')
  const saveTask = db.prepare(`
    INSERT INTO assigned_tasks (scope, id, document) VALUES (?, ?, ?)
    ON CONFLICT(scope, id) DO UPDATE SET document = excluded.document
  `)
  const deleteTask = db.prepare('DELETE FROM assigned_tasks WHERE scope = ? AND id = ?')
  const deleteOutside = db.prepare('DELETE FROM assigned_tasks WHERE scope NOT IN (SELECT value FROM json_each(?))')
  const clearTasks = db.prepare('DELETE FROM assigned_tasks')
  const tasks = db.prepare('SELECT document FROM assigned_tasks ORDER BY scope, id')
  const count = db.prepare('SELECT COUNT(*) AS total FROM assigned_tasks')

  function get() {
    const row = current.get()!
    const account = row.document === null ? null : asanaAccount.parse(JSON.parse(String(row.document)))
    return { revision: String(row.revision), account }
  }

  function putTask(task: AsanaTask) {
    const value = asanaTask.parse(task)
    saveTask.run(value.ref.scope, value.ref.id, JSON.stringify(value))
  }

  function validateRevision(revision: string) {
    return current.get()?.revision === revision
  }

  return {
    get,
    tasks: () => tasks.all().map(({ document }) => asanaTask.parse(JSON.parse(String(document)))),
    count: () => Number(count.get()?.total ?? 0),
    configure(expected: string, account: AsanaAccount | null, retain = false) {
      const changed = transaction(() => {
        if (!validateRevision(expected)) return false
        saveConnection.run(randomUUID(), account ? JSON.stringify(asanaAccount.parse(account)) : null)
        if (account && retain) deleteOutside.run(JSON.stringify(account.selected))
        else clearTasks.run()
        return true
      })
      if (changed) db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
      return changed
    },
    refresh(revision: string, account: AsanaAccount, entries: AsanaTask[]) {
      return transaction(() => {
        if (!validateRevision(revision)) return false
        saveConnection.run(randomUUID(), JSON.stringify(asanaAccount.parse(account)))
        clearTasks.run()
        for (const task of entries) if (!task.completed) putTask(task)
        return true
      })
    },
    failed(revision: string, message: string) {
      transaction(() => {
        const { revision: active, account } = get()
        if (active === revision && account) saveConnection.run(revision, JSON.stringify({ ...account, syncError: message }))
      })
    },
    reconcile(revision: string, currentTask: AsanaTask, assigned: boolean) {
      transaction(() => {
        if (!validateRevision(revision)) return
        if (assigned && !currentTask.completed) putTask(currentTask)
        else deleteTask.run(currentTask.ref.scope, currentTask.ref.id)
        rotateRevision.run(randomUUID())
      })
    },
    close: () => db.close()
  }
}

export type AsanaStore = ReturnType<typeof openAsanaStore>
