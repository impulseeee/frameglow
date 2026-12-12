import { get, set, setMany, delMany, keys } from 'idb-keyval'
import { strFromU8, strToU8, zipSync, unzipSync } from 'fflate'
import { type Asset, type Project, type Clip, uid, clip, demo, clamp } from './model'
import { waitEvent } from './render'
import { peaks } from './sound'

export function download(file: Blob, name: string) {
  const url = URL.createObjectURL(file),
    link = document.createElement('a')
  link.href = url
  link.download = name.replace(/[\\/:*?"<>|]/g, '_')
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 120000)
}
const videoPattern = /\.(mov|mp4|webm|m4v|mkv|avi|ogv)$/i
export async function loadFile(file: File): Promise<Asset> {
  const id = uid(),
    src = URL.createObjectURL(file)
  const kind =
    file.type.startsWith('image/') || /\.(png|jpe?g|webp|bmp|avif)$/i.test(file.name)
      ? 'image'
      : file.type.startsWith('audio/') || /\.(wav|mp3|m4a|ogg|aac|flac)$/i.test(file.name)
        ? 'audio'
        : file.type.startsWith('video/') || videoPattern.test(file.name)
          ? 'video'
          : null
  try {
    if (!kind || !file.size) throw new Error('无效的媒体文件')
    const a: Asset = {
      id,
      src,
      kind,
      mime: file.type,
      name: file.name,
      width: 0,
      height: 0,
      duration: 4,
      thumb: '',
    }
    let img: HTMLImageElement | HTMLVideoElement | undefined
    if (kind === 'image') {
      img = new Image()
      img.src = src
      await img.decode()
      a.width = img.naturalWidth
      a.height = img.naturalHeight
      a.silent = true
    } else {
      const el = document.createElement('video')
      el.muted = true
      el.playsInline = true
      const loaded = waitEvent(el, 'loadeddata')
      el.src = src
      await loaded
      if (!Number.isFinite(el.duration)) {
        const changed = waitEvent(el, 'durationchange', 4000)
        el.currentTime = 1e9
        await changed
        el.currentTime = 0
      }
      if (!Number.isFinite(el.duration) || !el.duration) throw new Error('无法读取素材时长')
      a.duration = el.duration
      if (kind === 'video') {
        a.width = el.videoWidth
        a.height = el.videoHeight
        if (!a.width) throw new Error('请先将视频转为 H.264 格式')
        const ready = waitEvent(el, 'seeked')
        el.currentTime = Math.min(a.duration * 0.1, 0.3)
        await ready
        img = el
      }
      if (kind === 'audio') a.peaks = await peaks(file).catch(() => [])
    }
    if (img) {
      const canvas = document.createElement('canvas')
      const fit = Math.min(600 / a.width, 400 / a.height, 1)
      canvas.width = Math.max(1, a.width * fit)
      canvas.height = Math.max(1, a.height * fit)
      canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height)
      a.thumb = canvas.toDataURL('image/jpeg', 0.86)
    }
    return a
  } catch (e) {
    URL.revokeObjectURL(src)
    throw e
  }
}
type Saved = { project: Project; selected: string; time: number }
const fileKey = (id: string) => 'file:' + id
const memory = new Set<string>()
async function getBlob(a: Asset) {
  return (await fetch(a.src)).blob()
}
export async function saveProject(saved: Saved) {
  const assets = saved.project.assets.filter((a) => a.src.startsWith('blob:') && !memory.has(a.id))
  const files = await Promise.all(
    assets.map(async (a) => [fileKey(a.id), await getBlob(a)] as [string, Blob]),
  )
  if (files.length) await setMany(files)
  for (const a of assets) memory.add(a.id)
  await set('recent', saved)
}
export async function restoreProject() {
  const data = await get<Saved>('recent')
  if (!data) return
  const used = new Set<string>()
  for (const a of data.project.assets)
    if (a.src.startsWith('blob:')) {
      const blob = await get<Blob>(fileKey(a.id))
      if (!blob) throw new Error('本地素材已失效')
      a.src = URL.createObjectURL(blob)
      memory.add(a.id)
      used.add(fileKey(a.id))
    }
  const stale = (await keys()).filter((k) => typeof k === 'string' && k.startsWith('file:') && !used.has(k))
  if (stale.length) await delMany(stale)
  return data
}
export async function archive(p: Project) {
  const files: Record<string, Uint8Array> = {}
  for (const a of p.assets)
    if (a.src.startsWith('blob:')) files[a.id] = new Uint8Array(await (await getBlob(a)).arrayBuffer())
  files['project.json'] = strToU8(JSON.stringify(p))
  download(
    new Blob([new Uint8Array(zipSync(files, { level: 0 }))], { type: 'application/zip' }),
    p.name + '.frame',
  )
}
export async function readArchive(file: File) {
  const files = unzipSync(new Uint8Array(await file.arrayBuffer()), { filter: (f) => f.compression === 0 })
  const p = JSON.parse(strFromU8(files['project.json'])) as Project
  const check = (cond: boolean) => {
    if (!cond) throw Error('工程文件已损坏')
  }
  const [rw, rh] = String(p.ratio).split(':').map(Number)
  check(
    /^\d{1,6}(?:\.\d{1,3})?:\d{1,6}$/.test(p.ratio) &&
      rw / rh >= 1 / 3 &&
      rw / rh <= 3 &&
      typeof p.name === 'string' &&
      !!p.tracks &&
      Array.isArray(p.assets) &&
      Array.isArray(p.clips),
  )
  const remap = new Map<string, string>()
  for (const a of p.assets) {
    check(typeof a.name === 'string' && ['audio', 'video', 'image'].includes(a.kind) && a.duration > 0)
    if (a.src.startsWith('blob:')) {
      check(!!files[a.id] && (!a.thumb || a.thumb.startsWith('data:image/jpeg;base64,')))
      const data = new Blob([new Uint8Array(files[a.id])], {
        type:
          a.mime && /^(image|video|audio)\//i.test(a.mime)
            ? a.mime
            : a.kind === 'image'
              ? 'image/' + a.name.split('.').pop()
              : a.kind + '/' + (a.name.split('.').pop() || 'mp4'),
      })
      const id = uid()
      remap.set(a.id, id)
      a.id = id
      a.src = URL.createObjectURL(data)
    } else check(/^\/demo\/[a-z]+\.(jpg|mp3|mp4)$/.test(a.src) && /^\/demo\/[a-z]+\.jpg$/.test(a.thumb))
  }
  p.clips = p.clips.map((c) => {
    check(
      typeof c.text === 'string' &&
        typeof c.track === 'string' &&
        typeof c.start === 'number' &&
        c.start >= 0 &&
        c.duration > 0 &&
        c.duration < 86400 &&
        c.speed > 0,
    )
    return clip({ ...c, assetId: remap.get(c.assetId) ?? c.assetId })
  })
  return p
}
export function initial() {
  const project = demo()
  return { project, time: 3, selected: project.clips[0].id }
}
export type Cue = { start: number; end: number; text: string }
export function srt(clips: Clip[]) {
  const pad = (n: number, digits = 2) => String(Math.floor(n)).padStart(digits, '0')
  function stamp(t: number) {
    const n = Math.round(t * 1000)
    return (
      pad(n / 3600000) + ':' + pad((n / 60000) % 60) + ':' + pad((n / 1000) % 60) + ',' + pad(n % 1000, 3)
    )
  }
  return clips
    .filter((c) => c.kind === 'subtitle')
    .sort((a, b) => a.start - b.start)
    .map(
      (c, i) =>
        i + 1 + '\r\n' + stamp(c.start) + ' --> ' + stamp(c.start + c.duration) + '\r\n' + c.text + '\r\n',
    )
    .join('\r\n')
}
export function readSubtitles(text: string): Cue[] {
  const seconds = (stamp: string) =>
    stamp
      .replace(',', '.')
      .split(':')
      .reduce((v, u) => v * 60 + Number(u), 0)
  const list: Cue[] = []
  for (const block of text
    .trim()
    .replace(/\r/g, '')
    .split(/\n[ \t]*\n+/)) {
    const lines = block.split('\n')
    const idx = lines.findIndex((l) => l.includes('-->'))
    if (idx < 0) continue
    const times = lines[idx].split('-->').map((s) => seconds(s.trim().split(/\s+/)[0]))
    const content = lines
      .slice(idx + 1)
      .join('\n')
      .replace(/<[^>]*>/g, '')
      .trim()
    if (content && times[1] > times[0] && times[0] >= 0)
      list.push({ start: times[0], end: times[1], text: content })
  }
  if (!list.length) throw Error('没有读到有效字幕，请选择 UTF-8 编码的 SRT 或 VTT 文件')
  return list
}
export function makeCaptions(list: Cue[], height: number) {
  return list.map((x) =>
    clip({
      kind: 'subtitle',
      track: 'subtitle',
      start: x.start,
      duration: clamp(x.end - x.start, 0.04, 86400),
      text: x.text,
      size: 53,
      y: Math.round(height * 0.36),
      outline: 5,
      bold: true,
      shadow: true,
    }),
  )
}
