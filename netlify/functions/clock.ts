import { tick } from '../../server/jobs'
export default async function scheduled() {
  await tick()
}
export const config = { schedule: '*/10 * * * *' }
