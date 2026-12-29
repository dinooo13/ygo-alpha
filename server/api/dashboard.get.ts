import type { DashboardResponse } from '../../shared/dashboard'
import { useDb } from '../db'
import { loadDashboard } from '../utils/dashboard'
import { requireUser } from '../utils/session'

/** Everything the dashboard counts and lists, in one answer (#240, ADR 0050). */
export default defineEventHandler(async (event): Promise<DashboardResponse> => {
  const user = await requireUser(event)
  return loadDashboard(useDb(), user.id)
})
