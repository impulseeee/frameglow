export interface Asset {
  id: string
  name: string
  kind: 'video' | 'image' | 'audio'
  src: string
  thumb: string
  duration: number
  width: number
  height: number
  peaks?: number[]
  silent?: boolean
  mime?: string
}
export type AnimKey = 'scale' | 'x' | 'y' | 'rotation' | 'opacity'
export interface Clip {
  id: string
  assetId: string
  kind: 'video' | 'image' | 'text' | 'subtitle' | 'sticker' | 'audio'
  track: string
  start: number
  duration: number
  offset: number
  speed: number
  scale: number
  x: number
  y: number
  rotation: number
  opacity: number
  blend: GlobalCompositeOperation
  flipX: boolean
  flipY: boolean
  mask: 'none' | 'circle' | 'rect' | 'heart' | 'diamond'
  keyColor: string
  tolerance: number
  brightness: number
  contrast: number
  saturation: number
  warmth: number
  hue: number
  blur: number
  volume: number
  fadeIn: number
  fadeOut: number
  animation: 'none' | 'fade' | 'zoomIn' | 'zoomOut' | 'slide' | 'bounce' | 'spin' | 'pulse'
  transition: string
  filter: string
  effect: string
  text: string
  font: string
  size: number
  bold: boolean
  italic: boolean
  color: string
  stroke: string
  outline: number
  shadow: boolean
  background: string
  align: 'center' | 'left' | 'right'
  spacing: number
  flourish: boolean
  crop: { left: number; right: number; top: number; bottom: number }
  keys: Partial<Record<AnimKey, { time: number; value: number }[]>>
}
export interface Project {
  pristineDemo?: boolean
  name: string
  assets: Asset[]
  clips: Clip[]
  ratio: string
  background: string
  tracks: Record<string, { locked: boolean; hidden: boolean }>
}
export interface EditorProps {
  project: Project
  time: number
  duration: number
  selected: Clip | undefined
  width: number
  height: number
  select: (id: string) => void
  seek: (seconds: number) => void
  update: (changes: Partial<Clip>) => void
  edit: (changes: Partial<Project>) => void
  notify: (message: string) => void
}
export interface TimelineProps extends EditorProps {
  split: () => void
  remove: () => void
  duplicate: () => void
  crop: () => void
  record: () => void
  transition: (id: string) => void
  addAsset: (id: string) => void
}
export interface InspectorProps extends EditorProps {
  crop: () => void
  applyStyle: () => void
  retouch: () => void
}
export function valueAt(c: Clip, k: AnimKey, t: number) {
  const keys = c.keys[k]
  if (!keys?.length) return c[k]
  const i = keys.findIndex((f) => f.time >= t)
  if (i < 0) return keys[keys.length - 1].value
  if (i === 0) return keys[0].value
  const a = keys[i - 1],
    b = keys[i]
  return a.value + ((t - a.time) / (b.time - a.time)) * (b.value - a.value)
}
export const uid = () => crypto.randomUUID?.() || Math.random().toString(36).slice(2)
export const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(n, min))
export const durationOf = (p: Project) => Math.max(0, ...p.clips.map((c) => c.start + c.duration))
export const active = (c: Clip, t: number) => c.start <= t && c.start + c.duration > t
export const mainClips = (p: Project) =>
  p.clips.filter((c) => c.track === 'video').sort((a, b) => a.start - b.start)
export const mainEnd = (p: Project) => mainClips(p).reduce((sum, c) => sum + c.duration, 0)
export function replaceMain(clips: Clip[], main: Clip[]) {
  let time = 0
  return [
    ...main.map((c) => {
      const start = time
      time += c.duration
      return { ...c, start }
    }),
    ...clips.filter((c) => c.track !== 'video'),
  ]
}
export const standardRatios = ['16:9', '9:16', '1:1', '4:3', '3:4', '2.35:1', '3:2', '2:3', '4:5', '5:4']
export function importRatio(w: number, h: number) {
  const r = w / h
  const standard = standardRatios.find((s) => {
    const [a, b] = s.split(':').map(Number)
    return Math.abs(r - a / b) < 0.0005
  })
  if (standard) return standard
  return r > 3 ? '2.35:1' : r < 1 / 3 ? '9:16' : w + ':' + h
}
export function sizeOf(ratio: string, short = 1080) {
  const [w, h] = ratio.split(':').map(Number)
  return {
    width: 2 * Math.round((w * short) / Math.min(w, h) / 2),
    height: 2 * Math.round((h * short) / Math.min(w, h) / 2),
  }
}
export const timeString = (n: number, full = true) => {
  const pad = (v: number) => String(Math.floor(v)).padStart(2, '0')
  const seconds = pad((n / 60) % 60) + ':' + pad(n % 60)
  return full
    ? pad(n / 3600) + ':' + seconds + ':' + pad((n % 1) * 30 + 0.00001)
    : n >= 3600
      ? pad(n / 3600) + ':' + seconds
      : seconds
}
export function clip(data: Partial<Clip> = {}): Clip {
  return {
    id: uid(),
    assetId: '',
    kind: 'video',
    track: 'video',
    start: 0,
    duration: 4,
    offset: 0,
    speed: 1,
    scale: 100,
    x: 0,
    y: 0,
    rotation: 0,
    opacity: 100,
    blend: 'source-over',
    flipX: false,
    flipY: false,
    mask: 'none',
    keyColor: '',
    tolerance: 25,
    brightness: 0,
    contrast: 0,
    saturation: 0,
    warmth: 0,
    hue: 0,
    blur: 0,
    volume: 100,
    fadeIn: 0,
    fadeOut: 0,
    animation: 'none',
    transition: 'none',
    filter: 'none',
    effect: 'none',
    text: '默认文本',
    font: 'sans-serif',
    size: 84,
    bold: false,
    italic: false,
    color: '#ffffff',
    stroke: '#131313',
    outline: 0,
    shadow: false,
    background: '',
    align: 'center',
    spacing: 0,
    flourish: false,
    crop: { left: 0, right: 0, top: 0, bottom: 0 },
    keys: {},
    ...data,
  }
}
export const textClip = (c: Clip) => c.kind === 'text' || c.kind === 'sticker' || c.kind === 'subtitle'
export function freeTrack(p: Project, prefix: string, start: number, duration: number) {
  for (let n = 1; ; n++) {
    const track = prefix + n
    if (
      !p.tracks[track]?.locked &&
      !p.tracks[track]?.hidden &&
      !p.clips.some((c) => c.track === track && c.start + c.duration > start && c.start < start + duration)
    )
      return track
  }
}
export const soundtrack: Asset[] = ['breeze', 'night', 'road'].map((id, i) => ({
  id,
  name: ['Summer Breeze', 'Night Window', 'Open Road'][i] + '.mp3',
  src: '/demo/' + id + '.mp3',
  thumb: '/demo/' + ['boat', 'sunset', 'car'][i] + '.jpg',
  kind: 'audio',
  duration: [24, 25.6, 30][i],
  width: 0,
  height: 0,
}))
export function blankProject(): Project {
  return { name: '未命名项目', assets: [], clips: [], tracks: {}, background: '#000000', ratio: '16:9' }
}
export function demo(): Project {
  const media: Asset[] = ['sea', 'wave', 'lemon', 'car', 'boat', 'sunset'].map((id, i) => {
    const img = i === 2 || i === 5,
      ext = img ? '.jpg' : '.mp4'
    return {
      id,
      name:
        ['阿马尔菲海岸小镇', '海边礁石浪花', '意大利柠檬树', '复古小车街道', '地中海帆船', '海上日落晚霞'][
          i
        ] + ext,
      src: '/demo/' + id + ext,
      thumb: '/demo/' + id + '.jpg',
      kind: img ? 'image' : 'video',
      duration: [8, 5, 4, 6, 7, 5][i],
      width: i ? 960 : 1600,
      height: i ? 540 : 900,
      silent: true,
    }
  })
  const main = [0, 1, 2, 3, 5].map((i, j) =>
    clip({
      assetId: media[i].id,
      kind: media[i].kind,
      duration: [5.5, 4.5, 4, 5, 5][j],
      animation: media[i].kind === 'image' ? 'zoomIn' : 'none',
      transition: j === 4 ? 'none' : 'dissolve',
    }),
  )
  return {
    ...blankProject(),
    pristineDemo: true,
    name: '海风来信',
    assets: [...media, soundtrack[0]],
    clips: [
      ...replaceMain([], main),
      clip({
        kind: 'text',
        text: 'Seaside',
        font: 'Seaside',
        size: 439,
        track: 'text1',
        start: 0.8,
        duration: 4.4,
        y: -61,
        rotation: -5,
        flourish: true,
        animation: 'fade',
        shadow: true,
      }),
      clip({
        kind: 'text',
        text: '海风来信',
        font: 'serif',
        size: 58,
        spacing: 71,
        track: 'text2',
        start: 1.8,
        duration: 4.65,
        y: 282,
        flourish: true,
        shadow: true,
        animation: 'fade',
      }),
      clip({ assetId: 'breeze', kind: 'audio', track: 'audio1', duration: 24, fadeOut: 1 }),
    ],
  }
}
export const filters: Record<string, [string, string]> = {
  none: ['原图', ''],
  film: ['胶片', 'sepia(.3) contrast(1.1) saturate(1.22)'],
  mint: ['薄荷', 'hue-rotate(338deg) saturate(1.2) brightness(1.1)'],
  bw: ['黑白', 'grayscale(1) contrast(1.12)'],
  warm: ['夕阳', 'sepia(.48) saturate(1.6)'],
  frost: ['冷调', 'hue-rotate(20deg) saturate(.8) contrast(1.15)'],
  pastel: ['奶油', 'brightness(1.18) contrast(.86) saturate(.8)'],
  retro: ['复古', 'sepia(.72) contrast(.9)'],
  city: ['城市', 'contrast(1.35) saturate(.72)'],
}
export const effects: Record<string, string> = {
  none: '无特效',
  vignette: '暗角',
  light: '漏光',
  grain: '颗粒',
  blur: '柔焦',
  mirror: '镜像',
  shake: '颤动',
  flash: '闪烁',
  pixel: '马赛克',
}
export const transitions: Record<string, string> = {
  none: '无转场',
  dissolve: '叠化',
  black: '渐黑',
  white: '闪白',
  slide: '左移',
  wipe: '擦除',
  circle: '圆形展开',
  zoom: '推近',
  up: '上移',
}
