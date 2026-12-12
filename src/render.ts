import {
  type Asset,
  type Clip,
  type Project,
  active,
  clamp,
  filters,
  mainClips,
  sizeOf,
  textClip,
  valueAt,
  durationOf,
} from './model'
type Context = CanvasRenderingContext2D
type Source = HTMLImageElement | HTMLVideoElement
type Hit = { id: string; inverse: DOMMatrix; w: number; h: number }
const PI = Math.PI

export function waitEvent(el: HTMLMediaElement | HTMLImageElement, event: string, ms = 18000) {
  return new Promise<void>((resolve, reject) => {
    const clean = () => {
      el.removeEventListener(event, good)
      el.removeEventListener('error', bad)
      clearTimeout(timer)
    }
    const good = () => {
      clean()
      resolve()
    }
    const bad = () => {
      clean()
      reject(new Error('无法解码素材，请检查文件或转换为 H.264 / AAC 格式'))
    }
    const timer = setTimeout(bad, ms)
    el.addEventListener(event, good)
    el.addEventListener('error', bad)
  })
}
function drawText(ctx: Context, c: Clip, maxWidth: number) {
  const f = c.size
  ctx.font = (c.italic ? 'italic ' : '') + (c.bold ? 'bold ' : '') + f + 'px ' + c.font
  ctx.letterSpacing = c.spacing + 'px'
  ctx.textBaseline = 'alphabetic'
  ctx.textAlign = c.align
  const measure = (s: string) => ctx.measureText(s).width - c.spacing
  const lines: string[] = []
  for (const paragraph of c.text.split('\n')) {
    if (c.kind !== 'subtitle') {
      lines.push(paragraph)
      continue
    }
    let line = ''
    for (const ch of Array.from(paragraph)) {
      if (line && measure(line + ch) > maxWidth * 0.91) {
        lines.push(line)
        line = ''
      }
      line += ch
    }
    lines.push(line)
  }
  const lead = f * 1.22
  const w = Math.max(10, ...lines.map(measure)),
    h = lead * lines.length
  if (c.background) {
    ctx.fillStyle = c.background
    ctx.beginPath()
    ctx.roundRect(-w / 2 - f * 0.32, -h / 2 - f * 0.08, w + f * 0.64, h + f * 0.16, f * 0.12)
    ctx.fill()
  }
  if (c.shadow) {
    ctx.shadowColor = c.font === 'Seaside' ? 'rgba(0,0,0,.35)' : 'rgba(0,0,0,.75)'
    ctx.shadowBlur = Math.max(
      1,
      Math.hypot(ctx.getTransform().a, ctx.getTransform().b) * Math.min(24, f * 0.15),
    )
    ctx.shadowOffsetY = ctx.shadowBlur * 0.28
  }
  const x =
    (c.align === 'left' ? -w / 2 : c.align === 'right' ? w / 2 : 0) +
    (c.align === 'center' ? c.spacing / 2 : c.align === 'right' ? c.spacing : 0)
  ctx.lineJoin = 'round'
  ctx.fillStyle = c.color
  for (const [i, s] of lines.entries()) {
    const metrics = ctx.measureText(s || '一')
    const baseline = (metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) * 0.5
    const y = lead * (i - (lines.length - 1) * 0.5) + baseline
    if (c.outline) {
      ctx.strokeStyle = c.stroke
      ctx.lineWidth = c.outline * 2
      ctx.strokeText(s, x, y)
    }
    ctx.fillText(s, x, y)
  }
  if (c.flourish) {
    ctx.beginPath()
    if (c.font === 'Seaside') {
      ctx.translate(0, f * 0.061)
      ctx.moveTo(-w * 0.33, f * 0.51)
      ctx.bezierCurveTo(-w * 0.17, f * 0.396, w * 0.39, f * 0.22, w * 0.36, f * 0.48)
      ctx.lineTo(w * 0.35, f * 0.504)
      ctx.bezierCurveTo(w * 0.4, f * 0.29, -w * 0.11, f * 0.42, -w * 0.33, f * 0.51)
      ctx.fill()
    } else {
      ctx.fillRect(-w / 2 - 3.3 * f, 0, 2.1 * f, 4)
      ctx.fillRect(w / 2 + 1.2 * f, 0, 2.1 * f, 4)
    }
  }
  return { w, h: c.font === 'Seaside' ? h * 0.76 : h }
}
function mask(ctx: Context, shape: string, w: number, h: number) {
  if (shape === 'none') return
  const r = Math.min(w, h) / 2
  ctx.beginPath()
  if (shape === 'circle') ctx.arc(0, 0, r, 0, 2 * PI)
  if (shape === 'rect') ctx.roundRect(-w * 0.4, -h * 0.4, w * 0.8, h * 0.8, r * 0.12)
  if (shape === 'diamond') {
    ctx.moveTo(-w / 2, 0)
    ctx.lineTo(0, -h / 2)
    ctx.lineTo(w / 2, 0)
    ctx.lineTo(0, h / 2)
  }
  if (shape === 'heart') {
    ctx.moveTo(0, r * 0.92)
    for (const i of [1, -1]) {
      ctx.bezierCurveTo(r * 0.18 * i, r * 0.65, r * 0.99 * i, r * 0.08, r * 0.99 * i, -r * 0.4)
      ctx.bezierCurveTo(r * 0.99 * i, -r * 0.96, r * 0.32 * i, -r * 1.16, 0, -r * 0.61)
      ctx.moveTo(0, r * 0.92)
    }
    // Close the two halves along the vertical center line.
  }
  ctx.clip()
}
function filter(c: Clip, factor: number) {
  const items = [filters[c.filter]?.[1] || '']
  if (c.brightness) items.push('brightness(' + (100 + c.brightness) + '%)')
  if (c.contrast) items.push('contrast(' + (100 + c.contrast) + '%)')
  if (c.saturation) items.push('saturate(' + (100 + c.saturation) + '%)')

  if (c.hue) items.push('hue-rotate(' + c.hue + 'deg)')
  const blur = (c.blur + (c.effect === 'blur' ? 13 : 0)) * factor
  if (blur) items.push('blur(' + blur + 'px)')
  return items.join(' ').trim() || 'none'
}
function texture(ctx: Context, effect: string, t: number, w: number, h: number) {
  let gradient: CanvasGradient | undefined
  if (effect === 'vignette') {
    gradient = ctx.createRadialGradient(0, 0, h * 0.16, 0, 0, Math.hypot(w, h) / 2)
    gradient.addColorStop(0, 'transparent')
    gradient.addColorStop(1, '#000b')
  }
  if (effect === 'light') {
    gradient = ctx.createRadialGradient(
      w * (0.5 + 0.12 * Math.sin(2 * t)),
      h * 0.3,
      0,
      w * 0.5,
      h * 0.3,
      w * 0.7,
    )
    gradient.addColorStop(0, '#ffe4a7e0')
    gradient.addColorStop(0.4, '#ff653050')
    gradient.addColorStop(1, '#ff5c1200')
  }
  if (gradient || effect === 'flash') {
    ctx.fillStyle = gradient || 'rgba(255,255,255,' + (0.44 * (1 + Math.sin(t * 8))) / 2 + ')'
    ctx.fillRect(-w / 2, -h / 2, w, h)
  }
  if (effect === 'grain') {
    const grain = document.createElement('canvas')
    grain.width = 180
    grain.height = 180
    const g = grain.getContext('2d')!,
      d = g.createImageData(180, 180)
    let seed = 1 + Math.floor(t * 24)
    for (let i = 0; i < d.data.length; i += 4) {
      seed = (1664525 * seed + 1013904223) >>> 0
      d.data[i] = d.data[i + 1] = d.data[i + 2] = seed % 256
      d.data[i + 3] = 55
    }
    g.putImageData(d, 0, 0)
    ctx.fillStyle = ctx.createPattern(grain, 'repeat')!
    ctx.fillRect(-w / 2, -h / 2, w, h)
  }
}
function drawMedia(ctx: Context, c: Clip, a: Asset, source: Source, W: number, H: number, t: number) {
  const { left, right, top, bottom } = c.crop
  const sx = (a.width * left) / 100,
    sy = (a.height * top) / 100,
    sw = (a.width * (100 - left - right)) / 100,
    sh = (a.height * (100 - top - bottom)) / 100
  const fit = Math.min(W / sw, H / sh),
    w = sw * fit,
    h = sh * fit
  mask(ctx, c.mask, w, h)
  ctx.save()
  if (c.effect === 'mirror') ctx.scale(-1, 1)
  const tf = ctx.getTransform()
  ctx.filter = filter(c, Math.hypot(tf.a, tf.b))
  if (c.keyColor || c.warmth || c.effect === 'pixel') {
    const temp = document.createElement('canvas'),
      res = c.effect === 'pixel' ? Math.min(58 / sw, 58 / sh) : Math.min(1, W / sw, H / sh)
    temp.width = Math.max(1, Math.round(sw * res))
    temp.height = Math.max(1, Math.round(sh * res))
    const g = temp.getContext('2d', { willReadFrequently: true })!
    g.drawImage(source, sx, sy, sw, sh, 0, 0, temp.width, temp.height)
    if (c.keyColor || c.warmth) {
      const rgb = parseInt(c.keyColor.slice(1), 16),
        key = [rgb >> 16, (rgb >> 8) & 255, rgb & 255]
      const d = g.getImageData(0, 0, temp.width, temp.height),
        p = d.data
      for (let i = 0; i < p.length; i += 4) {
        if (c.keyColor) {
          const dist = Math.sqrt((p[i] - key[0]) ** 2 + (p[i + 1] - key[1]) ** 2 + (p[i + 2] - key[2]) ** 2)
          p[i + 3] *= clamp((dist - c.tolerance * 3) / 24, 0, 1)
        }
        if (c.warmth) {
          p[i] *= 1 + c.warmth * 0.003
          p[i + 2] *= 1 - c.warmth * 0.003
        }
      }
      g.putImageData(d, 0, 0)
    }
    ctx.imageSmoothingEnabled = c.effect !== 'pixel'
    ctx.drawImage(temp, -w / 2, -h / 2, w, h)
  } else ctx.drawImage(source, sx, sy, sw, sh, -w / 2, -h / 2, w, h)
  ctx.restore()
  texture(ctx, c.effect, t, w, h)
  return { w, h }
}
function transform(ctx: Context, c: Clip, t: number, W: number, H: number) {
  let x = valueAt(c, 'x', t),
    y = valueAt(c, 'y', t),
    rotation = valueAt(c, 'rotation', t)
  let scale = valueAt(c, 'scale', t) / 100,
    alpha = valueAt(c, 'opacity', t) / 100
  const f = t / c.duration,
    enter = Math.min(t / 0.55, f * 2, 1)
  switch (c.animation) {
    case 'fade':
      alpha *= clamp(Math.min(t, c.duration - t) / Math.min(0.5, c.duration / 3), 0, 1)
      break
    case 'zoomIn':
      scale *= 1 + f * 0.19
      break
    case 'zoomOut':
      scale *= 1.19 - f * 0.19
      break
    case 'slide':
      x -= W * (1 - enter) ** 3
      break
    case 'bounce':
      y -= H * 0.4 * Math.abs(Math.cos(enter * 2.6 * PI)) * (1 - enter)
      break
    case 'spin':
      rotation += 360 * enter
      break
    case 'pulse':
      scale *= 1 + 0.05 * Math.sin(PI * t * 2)
      break
  }
  if (c.effect === 'shake') {
    x += 15 * Math.sin(51 * t)
    y += 16 * Math.cos(43 * t)
    scale *= 1.05
  }
  ctx.translate(W / 2 + x, H / 2 + y)
  ctx.rotate((rotation * PI) / 180)
  ctx.scale((c.flipX ? -1 : 1) * scale, (c.flipY ? -1 : 1) * scale)
  ctx.globalCompositeOperation = c.blend
  ctx.globalAlpha *= alpha
}

export class Renderer {
  private pool = new Map<string, { src: Source; ready: Promise<void>; url: string }>()
  private hits: Hit[] = []
  private serial = 0
  constructor(public canvas: HTMLCanvasElement) {}
  hit(x: number, y: number) {
    for (const item of [...this.hits].reverse()) {
      const p = item.inverse.transformPoint({ x, y })
      if (Math.abs(p.x) <= item.w / 2 && Math.abs(p.y) <= item.h / 2) return item.id
    }
  }
  private async load(c: Clip, a: Asset, local: number, playing: boolean) {
    let entry = this.pool.get(c.id)
    if (!entry || entry.url !== a.src) {
      const src = a.kind === 'image' ? new Image() : document.createElement('video')
      const ready = waitEvent(src, a.kind === 'image' ? 'load' : 'loadeddata')
      if (src instanceof HTMLVideoElement) {
        src.muted = true
        src.playsInline = true
        src.preload = 'auto'
      }
      src.src = a.src
      entry = { src, ready, url: a.src }
      this.pool.set(c.id, entry)
    }
    await entry.ready
    const el = entry.src
    if (el instanceof HTMLVideoElement) {
      const target = clamp(c.offset + local * c.speed, 0, Math.max(0, el.duration - 0.001))
      if (!playing) el.pause()
      if (
        !(playing && el.seeking) &&
        Math.abs(el.currentTime - target) > (playing && !el.paused ? 0.105 : 0.0001)
      ) {
        const seek = waitEvent(el, 'seeked')
        el.currentTime = target
        await seek
      } else if (el.seeking) await waitEvent(el, 'seeked')
      if (playing && el.playbackRate !== c.speed) el.playbackRate = c.speed
      if (playing && el.paused) {
        void el.play().catch(() => {})
      }
    }
    return el
  }
  async draw(p: Project, seconds: number, playing = false) {
    const serial = ++this.serial
    const t = clamp(seconds, 0, Math.max(0, durationOf(p) - 0.0001))
    const { width: W, height: H } = sizeOf(p.ratio)
    const clips = mainClips(p)
    const main = p.tracks.video?.hidden ? undefined : clips.find((c) => active(c, t))
    const next = main && main.transition !== 'none' ? clips[clips.indexOf(main) + 1] : undefined
    const overlap = next && main ? Math.min(0.55, main.duration / 2, next.duration / 2) : 0
    const f = next && overlap ? clamp(1 - (next.start - t) / overlap, 0, 1) : 0
    const other = p.clips.filter(
      (c) => c.track !== 'video' && c.kind !== 'audio' && active(c, t) && !p.tracks[c.track]?.hidden,
    )
    other.sort(
      (a, b) =>
        Number(textClip(a)) - Number(textClip(b)) || b.track.localeCompare(a.track, 'en', { numeric: true }),
    )
    const all = [...(main ? [main] : []), ...(next && f ? [next] : []), ...other]
    const assets = new Map(p.assets.map((a) => [a.id, a]))
    const sources = new Map<string, Source>()
    for (const [id, entry] of this.pool) {
      if (!all.some((c) => c.id === id)) {
        if (entry.src instanceof HTMLVideoElement) entry.src.pause()
        if (this.pool.size > 9 || !p.clips.some((c) => c.id === id)) this.pool.delete(id)
      }
    }
    await Promise.all(
      all.map(async (c) => {
        const a = assets.get(c.assetId)
        if (a) sources.set(c.id, await this.load(c, a, Math.max(t - c.start, 0), playing && c !== next))
      }),
    )
    if (this.serial !== serial) return
    const ctx = this.canvas.getContext('2d')!
    ctx.setTransform(this.canvas.width / W, 0, 0, this.canvas.height / H, 0, 0)
    ctx.fillStyle = p.background
    ctx.fillRect(0, 0, W, H)
    this.hits = []
    const paint = (c: Clip) => {
      ctx.save()
      const local = Math.max(0, t - c.start)
      transform(ctx, c, local, W, H)
      const a = assets.get(c.assetId)
      const area = a ? drawMedia(ctx, c, a, sources.get(c.id)!, W, H, local) : drawText(ctx, c, W)
      this.hits.push({ id: c.id, inverse: ctx.getTransform().inverse(), ...area })
      ctx.restore()
    }
    if (main && next && f > 0) {
      const type = main.transition
      const ease = f * f * (3 - 2 * f)
      if (type === 'black' || type === 'white') {
        paint(f < 0.5 ? main : next)
        ctx.save()
        ctx.globalAlpha = 1 - Math.abs(f - 0.5) * 2
        ctx.fillStyle = type
        ctx.fillRect(0, 0, W, H)
        ctx.restore()
      } else {
        ctx.save()
        if (type === 'slide') ctx.translate(-W * ease, 0)
        if (type === 'up') ctx.translate(0, -H * ease)
        if (type === 'zoom') {
          ctx.translate(-W * ease * 0.12, -H * ease * 0.12)
          ctx.scale(1 + 0.24 * ease, 1 + 0.24 * ease)
        }
        paint(main)
        ctx.restore()
        ctx.save()
        if (type === 'slide') ctx.translate(W * (1 - ease), 0)
        else if (type === 'up') ctx.translate(0, H * (1 - ease))
        else if (type === 'wipe' || type === 'circle') {
          ctx.beginPath()
          if (type === 'wipe') ctx.rect(0, 0, W * ease, H)
          else ctx.arc(W / 2, H / 2, (Math.hypot(W, H) / 2) * ease, 0, PI * 2)
          ctx.clip()
        } else ctx.globalAlpha = ease
        paint(next)
        ctx.restore()
      }
    } else if (main) paint(main)
    other.forEach(paint)
  }
  dispose() {
    this.serial++
    for (const entry of this.pool.values()) {
      if (entry.src instanceof HTMLVideoElement) entry.src.pause()
    }
    this.pool.clear()
  }
}
