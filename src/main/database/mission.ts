import type { DatabaseSync } from 'node:sqlite'
import { defaultWidgets, widgetSetting, type MissionRequest, type MissionSnapshot, type WidgetId, type WidgetSettings } from '../../shared/mission'

export const missionMigration = `
  CREATE TABLE IF NOT EXISTS mission_settings (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    widgets TEXT NOT NULL CHECK (json_valid(widgets))
  ) STRICT;
  CREATE TABLE IF NOT EXISTS attention_acknowledgements (
    key TEXT PRIMARY KEY NOT NULL,
    acknowledged_at INTEGER NOT NULL
  ) STRICT;
`

function mergeWidgets(value: unknown): WidgetSettings {
  const widgets = new Map<WidgetId, WidgetSettings[number]>()
  for (const raw of Array.isArray(value) ? value : []) {
    const parsed = widgetSetting.safeParse(raw)
    if (parsed.success) widgets.set(parsed.data.id, parsed.data)
  }
  for (const widget of defaultWidgets) if (!widgets.has(widget.id)) widgets.set(widget.id, widget)
  return [...widgets.values()]
}

export function openMission(db: DatabaseSync) {
  const preferences = db.prepare('SELECT widgets FROM mission_settings WHERE singleton = 1')
  const configure = db.prepare('INSERT INTO mission_settings VALUES (1, ?) ON CONFLICT(singleton) DO UPDATE SET widgets = excluded.widgets')
  const acknowledged = db.prepare('SELECT key FROM attention_acknowledgements')
  const mark = db.prepare('INSERT OR IGNORE INTO attention_acknowledgements VALUES (?, ?)')
  const clear = db.prepare('DELETE FROM attention_acknowledgements WHERE key = ?')
  const prune = db.prepare(`DELETE FROM attention_acknowledgements WHERE key IN (
    SELECT key FROM attention_acknowledgements ORDER BY acknowledged_at DESC, rowid DESC LIMIT -1 OFFSET 3000
  )`)

  return (request: MissionRequest): MissionSnapshot => {
    if (request.action === 'configure') configure.run(JSON.stringify(request.widgets))
    if (request.action === 'acknowledge') {
      if (request.acknowledged) {
        mark.run(request.key, Date.now())
        prune.run()
      } else clear.run(request.key)
    }
    const row = preferences.get()
    return {
      widgets: row ? mergeWidgets(JSON.parse(String(row.widgets))) : defaultWidgets,
      acknowledged: acknowledged.all().map(({ key }) => String(key))
    }
  }
}
