import { ref } from 'vue'
import { listParts } from './parts'

/** Number of parts low on stock; shared by the nav badge and the Parts page. */
export const lowStockCount = ref(0)

export async function refreshLowCount(): Promise<void> {
  try {
    lowStockCount.value = (await listParts(true)).length
  } catch {
    /* keep the previous count */
  }
}
