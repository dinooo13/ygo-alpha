import { setHeader } from 'h3'
import type { AssistantUsage } from '../../../shared/assistant-chat'
import { useDb } from '../../db'
import { getAssistantUsage } from '../../utils/assistant-budget'
import { requireUser } from '../../utils/session'

/** The caller's usage budget (#203): each window's used share and when it frees up again. */
export default defineEventHandler(async (event): Promise<AssistantUsage> => {
  setHeader(event, 'Cache-Control', 'private, no-store')
  const user = await requireUser(event)
  return getAssistantUsage(useDb(), user.id)
})
