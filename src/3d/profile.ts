import { CAP_COLORS, CAP_ICONS, readProfile } from '../../shared/3d/profile'
import type { PlayerProfile, SeatLook } from '../../shared/3d/profile'

const key = 'tgs3d-player-profile'
export function mountProfile(root: HTMLElement, update: (profile: PlayerProfile) => void) {
  const name = root.querySelector<HTMLInputElement>('#profile-name')!
  const color = root.querySelector<HTMLSelectElement>('#profile-color')!
  const icon = root.querySelector<HTMLSelectElement>('#profile-icon')!
  const preview = root.querySelector<HTMLElement>('#profile-preview')!
  let stored: unknown
  try { stored = JSON.parse(localStorage.getItem(key) ?? 'null') } catch { /* Storage is optional. */ }
  let value = readProfile(stored)
  Object.entries(CAP_COLORS).forEach(([key, colorOption]) => color.add(new Option(colorOption.label, key)))
  Object.entries(CAP_ICONS).forEach(([key, glyph]) => icon.add(new Option(glyph, key)))
  name.value = value.name
  color.value = value.color ?? ''
  icon.value = value.icon ?? ''
  const paint = () => {
    preview.textContent = CAP_ICONS[value.icon ?? 'dot']
    preview.style.setProperty('--player-color', CAP_COLORS[value.color ?? 'teal'].badge)
  }
  const save = () => {
    value = readProfile({ name: name.value, color: color.value, icon: icon.value })
    paint()
    try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* Storage is optional. */ }
    update(value)
  }
  name.addEventListener('input', save)
  name.addEventListener('change', () => { name.value = value.name })
  color.addEventListener('change', save)
  icon.addEventListener('change', save)
  paint()
  return { get value() { return value } }
}

export function paintBadge(element: HTMLElement, appearance: SeatLook) {
  element.textContent = CAP_ICONS[appearance.icon]
  element.style.setProperty('--player-color', CAP_COLORS[appearance.color].badge)
}

export function appendSeatName(element: HTMLElement, appearance: SeatLook, suffix = '') {
  const icon = document.createElement('i')
  icon.className = 'player-dot'
  icon.setAttribute('aria-hidden', 'true')
  paintBadge(icon, appearance)
  element.append(icon, document.createTextNode(appearance.name + suffix))
}
