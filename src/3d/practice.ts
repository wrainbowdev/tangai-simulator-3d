import { pose } from '../../shared/3d/shot'
import type { Board, Shot3D } from '../../shared/3d/shot'

type Practice = Board & { name: string; detail: string; aim: Omit<Shot3D, 'power'> }

export const practice: Practice[] = [
  {
    name: '直弹留位', detail: '从直线擦碰开始练停位。', boxHeight: 0.048,
    initial: [pose(0.21, 0.185), pose(0.21, -0.075)],
    aim: { yaw: 0, pitch: 0, offset: 0 },
  },
  {
    name: '边沿偏心', detail: '试着把对方盖弹出桌沿，让自己的盖留在桌上。', boxHeight: 0.048,
    initial: [pose(0.17, 0.085), pose(0.33, 0.125)],
    aim: { yaw: Math.atan2(0.16, -0.04), pitch: 0, offset: 0 },
  },
  {
    name: '绕盒擦碰', detail: '沿白盒右侧贴桌经过，试着擦碰橙盖。', boxHeight: 0.048,
    initial: [pose(0.02, 0.165), pose(0.20, -0.14)],
    aim: { yaw: Math.atan2(0.18, 0.305), pitch: 0, offset: 0 },
  },
]
