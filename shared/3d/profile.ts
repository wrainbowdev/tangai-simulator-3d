export const CAP_COLORS = {
  teal: { label: '青绿', shell: 0x218b80, badge: '#8aefd7' },
  amber: { label: '琥珀', shell: 0xc36d22, badge: '#ffd183' },
  blue: { label: '靛蓝', shell: 0x4156b4, badge: '#9fbbff' },
  violet: { label: '紫罗兰', shell: 0x9e4a94, badge: '#f5a5ea' },
  coral: { label: '珊瑚红', shell: 0xb63f48, badge: '#ffa4a9' },
  stone: { label: '月光白', shell: 0xb3afa3, badge: '#e4ded1' },
} as const

export const CAP_ICONS = { dot: '●', bars: 'Ⅱ', triangle: '▲', diamond: '◆', cross: '✚', square: '■' } as const
export type CapColor = keyof typeof CAP_COLORS
export type CapIcon = keyof typeof CAP_ICONS
export type PlayerProfile = { name: string; color: CapColor | null; icon: CapIcon | null }
export type SeatLook = { name: string; color: CapColor; icon: CapIcon }

export function readProfile(value: unknown): PlayerProfile {
  const profile = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
  const name = typeof profile.name === 'string'
    ? [...profile.name.replace(/[\p{Cc}\p{Cf}]/gu, '').trim()].slice(0, 16).join('')
    : ''
  return {
    name,
    color: typeof profile.color === 'string' && Object.hasOwn(CAP_COLORS, profile.color) ? profile.color as CapColor : null,
    icon: typeof profile.icon === 'string' && Object.hasOwn(CAP_ICONS, profile.icon) ? profile.icon as CapIcon : null,
  }
}

function unique<T extends string>(chosen: (T | null)[], palette: T[]) {
  const used = new Set<T>()
  const chosenOnce = chosen.map(key => {
    if (key === null || used.has(key)) return null
    used.add(key)
    return key
  })
  return chosenOnce.map((key, seat) => {
    if (key !== null) return key
    const available = !used.has(palette[seat]) ? palette[seat] : palette.find(option => !used.has(option))!
    used.add(available)
    return available
  })
}

// Resolve in physical seat order on both peers, irrespective of demon role.
export function seatLooks(profiles: readonly (PlayerProfile | null)[], defaults: readonly string[]): SeatLook[] {
  const requests = defaults.map((_, i) => readProfile(profiles[i]))
  const colors = unique(requests.map(p => p.color), Object.keys(CAP_COLORS) as CapColor[])
  const icons = unique(requests.map(p => p.icon), Object.keys(CAP_ICONS) as CapIcon[])
  const names = requests.map((p, seat) => p.name || defaults[seat])
  return requests.map((_, seat) => ({
    name: names.some((name, i) => i !== seat && name === names[seat]) ? names[seat] + ' · ' + (seat + 1) : names[seat],
    color: colors[seat],
    icon: icons[seat],
  }))
}
