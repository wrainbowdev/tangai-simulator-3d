import { Quaternion, Vector3 } from 'three'
import type { Pose, Rotation, ShotResult } from '../../shared/3d/shot'

function quaternion({ x, y, z, w }: Rotation) {
  return new Quaternion(x, y, z, w)
}

export function sampleReplay<T extends readonly Pose[]>(result: ShotResult<T, number>, seconds: number): T {
  if (seconds >= result.duration) return result.final
  const frames = result.frames
  let low = 0
  let high = frames.length - 1
  while (high - low > 1) {
    const middle = (low + high) >> 1
    if (frames[middle].time <= seconds) low = middle
    else high = middle
  }
  const start = frames[low]
  const end = frames[high]
  const t = Math.max(0, (seconds - start.time) / (end.time - start.time))
  const interpolate = (i: number) => ({
    position: new Vector3().copy(start.table[i].position).lerp(end.table[i].position, t),
    rotation: quaternion(start.table[i].rotation).slerp(quaternion(end.table[i].rotation), t),
  })
  return start.table.map((_, i) => interpolate(i)) as unknown as T
}
