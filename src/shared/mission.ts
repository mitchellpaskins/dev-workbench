import { z } from 'zod'

export const widgetId = z.enum(['attention', 'running', 'deadlines', 'connections', 'calendar', 'inbox', 'github'])
export const widgetSetting = z.strictObject({
  id: widgetId, enabled: z.boolean(), collapsed: z.boolean()
})
export const widgetSettings = z.array(widgetSetting).length(widgetId.options.length)
  .refine((widgets) => new Set(widgets.map(({ id }) => id)).size === widgetId.options.length)
export const defaultWidgets: z.infer<typeof widgetSettings> = widgetId.options.map((id) => ({ id, enabled: true, collapsed: false }))

const eventKey = z.string().min(1).max(4096)
export const missionSnapshot = z.strictObject({ widgets: widgetSettings, acknowledged: z.array(eventKey) })
export const missionRequest = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('read') }),
  z.strictObject({ action: z.literal('configure'), widgets: widgetSettings }),
  z.strictObject({ action: z.literal('acknowledge'), key: eventKey, acknowledged: z.boolean() })
])
export const missionArgs = z.tuple([missionRequest])
export const missionChannel = 'workbench:mission'
export type MissionRequest = z.infer<typeof missionRequest>
export type MissionSnapshot = z.infer<typeof missionSnapshot>
export type WidgetSettings = z.infer<typeof widgetSettings>
export type WidgetId = z.infer<typeof widgetId>
