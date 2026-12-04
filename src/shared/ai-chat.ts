import { z } from 'zod'

export const chatProviders = {
  codex: {
    label: 'Codex',
    context: 'workspace',
    capabilities: { modelSelection: true, reasoningEffort: true, streaming: true, stop: true }
  },
  ollama: {
    label: 'Ollama',
    context: 'messages',
    capabilities: { modelSelection: true, reasoningEffort: false, streaming: true, stop: true }
  }
} as const

const provider = z.enum(['ollama'])
export type GeneralProvider = z.infer<typeof provider>
const model = z.string().min(1).max(256)
const id = z.uuid()
export const maxGeneralPrompt = 12_000
export const maxGeneralReply = 64_000
export const maxGeneralTurns = 32
export const maxGeneralChats = 20
const prompt = z.string().trim().min(1).max(maxGeneralPrompt)

const summary = z.strictObject({
  id, provider, title: z.string().min(1).max(90), model: model.nullable(), running: z.boolean()
})
const turn = z.strictObject({
  id, prompt, text: z.string().max(maxGeneralReply), model,
  status: z.enum(['running', 'complete', 'stopped', 'failed']),
  error: z.string().nullable()
})
const chat = summary.extend({ turns: z.array(turn).max(maxGeneralTurns) })
export type GeneralChatSummary = z.infer<typeof summary>
export type GeneralChat = z.infer<typeof chat>
export type GeneralTurn = z.infer<typeof turn>

const aiChatAction = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('list') }),
  z.strictObject({ action: z.literal('models'), provider }),
  z.strictObject({ action: z.literal('create'), provider }),
  z.strictObject({ action: z.literal('read'), id }),
  z.strictObject({ action: z.literal('send'), id, model, prompt, includeHistory: z.boolean() }),
  z.strictObject({ action: z.literal('stop'), id, turnId: id }),
  z.strictObject({ action: z.literal('remove'), id })
])
export const aiChatArgs = z.tuple([aiChatAction])
export const aiChatChannel = 'workbench:ai-chat'
export const aiChatReply = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('list'), chats: z.array(summary).max(maxGeneralChats) }),
  z.strictObject({ status: z.literal('models'), models: z.array(model).max(256) }),
  z.strictObject({ status: z.literal('chat'), chat }),
  z.strictObject({ status: z.literal('removed') }),
  z.strictObject({ status: z.literal('error'), message: z.string().max(300) })
])
export type AiChatAction = z.infer<typeof aiChatAction>
export type AiChatReply = z.infer<typeof aiChatReply>
