import type { Asset, Clip, Project } from './model'

const MiB = 1024 ** 2
const maxDecoded = 320 * MiB

function audible(project: Project, clip: Clip) {
  return (
    (clip.kind === 'video' || clip.kind === 'audio') && clip.volume > 0 && !project.tracks[clip.track]?.hidden
  )
}

// Fade times are in timeline seconds, even when the source plays at a different speed.
function level(c: Clip, elapsed: number) {
  return (
    (c.volume / 100) *
    Math.max(
      0,
      Math.min(
        c.fadeIn > 0 ? elapsed / c.fadeIn : 1,
        c.fadeOut > 0 ? (c.duration - elapsed) / c.fadeOut : 1,
        1,
      ),
    )
  )
}

type Voice = {
  src: string
  element: HTMLAudioElement
  input?: MediaElementAudioSourceNode
  gain?: GainNode
  pending: boolean
  lastSeek: number
}

const voices = new Map<string, Voice>()
let context: AudioContext | undefined

function makeVoice(src: string): Voice {
  const element = new Audio(src)
  element.preload = 'auto'
  // BufferSource playbackRate also changes pitch. Keep preview and export consistent.
  element.preservesPitch = false
  const voice: Voice = { src, element, pending: false, lastSeek: -Infinity }
  if (context) {
    voice.input = context.createMediaElementSource(element)
    voice.gain = context.createGain()
    voice.input.connect(voice.gain).connect(context.destination)
  }
  return voice
}

function release(id: string, voice: Voice) {
  voice.element.pause()
  voice.input?.disconnect()
  voice.gain?.disconnect()
  voice.element.removeAttribute('src')
  voice.element.load()
  voices.delete(id)
}

/** Call on a user initiated play and on subsequent updates to the timeline clock. */
export function syncSound(project: Project, time: number, playing: boolean, master: number) {
  if (!playing) {
    for (const { element } of voices.values()) if (!element.paused) element.pause()
    return
  }
  if (!context && typeof AudioContext !== 'undefined') context = new AudioContext()
  if (context?.state === 'suspended') void context.resume().catch(() => {})

  const active = new Set<string>()
  const now = performance.now()
  for (const clip of project.clips) {
    const elapsed = time - clip.start
    if (elapsed < 0 || elapsed >= clip.duration || !audible(project, clip)) continue
    const asset = project.assets.find((a) => a.id === clip.assetId)
    if (!asset || asset.silent) continue

    active.add(clip.id)
    let voice = voices.get(clip.id)
    if (!voice || voice.src !== asset.src) {
      if (voice) release(clip.id, voice)
      voice = makeVoice(asset.src)
      voices.set(clip.id, voice)
    }
    const { element, gain } = voice
    if (element.error) continue
    const volume = level(clip, elapsed) * master
    if (gain) gain.gain.value = volume
    else element.volume = Math.min(1, Math.max(0, volume))
    if (element.playbackRate !== clip.speed) element.playbackRate = clip.speed

    const target = clip.offset + elapsed * clip.speed
    if (target >= element.duration) {
      if (!element.paused) element.pause()
      continue
    }
    const drift = Math.abs(element.currentTime - target) / clip.speed
    if ((element.paused && drift > 0.01) || (!element.seeking && drift > 0.1 && now - voice.lastSeek > 180)) {
      element.currentTime = target
      voice.lastSeek = now
    }
    if (element.paused && !voice.pending) {
      voice.pending = true
      const current = voice
      void element
        .play()
        .catch(() => {})
        .finally(() => {
          current.pending = false
        })
    }
  }
  for (const [id, voice] of voices) if (!active.has(id)) release(id, voice)
}

export function stopSound() {
  for (const [id, voice] of voices) release(id, voice)
  if (context) void context.close().catch(() => {})
  context = undefined
}

/** A lightweight local-only envelope. Missing peaks do not imply a silent asset. */
export async function peaks(file: Blob): Promise<number[]> {
  if (file.size > 128 * MiB) return []
  try {
    const decoder = new OfflineAudioContext(1, 1, 8000)
    const decoded = await decoder.decodeAudioData(await file.arrayBuffer())
    const channels = Array.from({ length: decoded.numberOfChannels }, (_, i) => decoded.getChannelData(i))
    const count = 800
    const stride = Math.max(1, Math.ceil(decoded.length / 1_500_000))
    const result = Array.from({ length: count }, (_, i) => {
      let peak = 0
      const end = Math.floor((decoded.length * (i + 1)) / count)
      for (const channel of channels) {
        for (let j = Math.floor((decoded.length * i) / count); j < end; j += stride)
          peak = Math.max(peak, Math.abs(channel[j]))
      }
      return peak
    })
    const max = Math.max(...result, 0.00001)
    return result.map((v) => +(v / max).toFixed(3))
  } catch {
    return []
  }
}

// Keep server-decoded WAVs as blobs. Only decode the part needed by the next
// render block, even when the original video is much longer than the cut.
interface Wave {
  pcm: Blob
  rate: number
  channels: number
}

async function readWave(file: Blob): Promise<Wave> {
  const header = new DataView(await file.slice(0, 4096).arrayBuffer())
  let rate = 0,
    channels = 0
  for (let i = 12; i + 8 <= header.byteLength;) {
    const tag = header.getUint32(i)
    const size = header.getUint32(i + 4, true)
    if (tag === 0x666d7420 && i + 24 <= header.byteLength && header.getUint16(i + 22, true) === 16) {
      channels = header.getUint16(i + 10, true)
      rate = header.getUint32(i + 12, true)
    }
    if (tag === 0x64617461 && channels && rate) {
      return { rate, channels, pcm: file.slice(i + 8, i + 8 + size) }
    }
    i += 8 + size + (size % 2)
  }
  throw new Error('无法读取转换后的音轨')
}

async function decode(asset: Asset, rate: number, signal?: AbortSignal): Promise<AudioBuffer | Wave | null> {
  const response = await fetch(asset.src, { signal })
  if (!response.ok) throw new Error('无法读取音频素材「' + asset.name + '」')
  const file = await response.blob()
  if (file.size <= 192 * MiB && asset.duration * rate * 2 * 4 <= maxDecoded) {
    try {
      const decoder = new OfflineAudioContext(1, 1, rate)
      return await decoder.decodeAudioData(await file.arrayBuffer())
    } catch {
      // Some browsers can play a video without supporting its container in decodeAudioData.
      signal?.throwIfAborted()
    }
  }
  if (file.size > 1024 * MiB) throw new Error('音频素材「' + asset.name + '」过大，请先分段或静音')
  const url = rate === 16000 ? '/api/decode?rate=16000&mono=1' : '/api/decode'
  const wav = await fetch(url, { method: 'POST', body: file, signal })
  if (wav.status === 204) return null
  if (!wav.ok) {
    const reason = await wav.json().catch(() => ({}))
    throw new Error(reason.error || '无法提取音频「' + asset.name + '」')
  }
  return readWave(await wav.blob())
}

async function schedule(
  ctx: OfflineAudioContext,
  audio: AudioBuffer | Wave,
  c: Clip,
  start: number,
  end: number,
) {
  const from = Math.max(0, start - c.start)
  const to = Math.min(c.duration, end - c.start)
  const when = (t: number) => Math.max(0, c.start + t - start)
  let offset = c.offset + from * c.speed
  const source = ctx.createBufferSource()
  if ('pcm' in audio) {
    const { pcm, rate, channels } = audio
    const stride = channels * 2
    const first = Math.max(0, Math.floor(offset * rate) - 1)
    const last = Math.ceil((c.offset + to * c.speed) * rate) + 1
    const chunk = pcm.slice(first * stride, last * stride)
    if (!chunk.size) return
    const wav = new Blob([wavHeader(rate, channels, chunk.size / stride), chunk])
    source.buffer = await ctx.decodeAudioData(await wav.arrayBuffer())
    offset -= first / rate
  } else {
    source.buffer = audio
  }
  source.playbackRate.value = c.speed
  const gain = ctx.createGain()
  source.connect(gain).connect(ctx.destination)

  gain.gain.setValueAtTime(level(c, from), when(from))

  // A short clip may have overlapping fades, meeting at a single peak.
  const points =
    c.fadeIn + c.fadeOut > c.duration
      ? [(c.duration * c.fadeIn) / (c.fadeIn + c.fadeOut)]
      : [c.fadeIn, c.duration - c.fadeOut]
  for (const t of points) {
    if (t > from && t < to) gain.gain.linearRampToValueAtTime(level(c, t), when(t))
  }
  gain.gain.linearRampToValueAtTime(level(c, to), when(to))
  source.start(when(from), offset)
  source.stop(when(to))
}

function wavHeader(rate: number, channels: number, frames: number) {
  const header = new DataView(new ArrayBuffer(44))
  const block = channels * 2
  const bytes = frames * block
  header.setUint32(0, 0x52494646) // RIFF
  header.setUint32(4, bytes + 36, true)
  header.setUint32(8, 0x57415645) // WAVE
  header.setUint32(12, 0x666d7420) // fmt
  header.setUint32(16, 16, true)
  header.setUint16(20, 1, true)
  header.setUint16(22, channels, true)
  header.setUint32(24, rate, true)
  header.setUint32(28, rate * block, true)
  header.setUint16(32, block, true)
  header.setUint16(34, 16, true)
  header.setUint32(36, 0x64617461) // data
  header.setUint32(40, bytes, true)
  return header
}

/** Mix a timeline range into 16-bit PCM. Bound render memory even for long projects. */
export async function mixSound(
  project: Project,
  start: number,
  duration: number,
  mode: 'export' | 'recognize',
  signal?: AbortSignal,
): Promise<Blob | null> {
  signal?.throwIfAborted()
  const rate = mode === 'export' ? 44100 : 16000
  const channels = mode === 'export' ? 2 : 1
  const frames = Math.round(duration * rate)
  const assets = new Map(project.assets.filter((a) => !a.silent).map((a) => [a.id, a]))
  const clips = project.clips.filter(
    (c) =>
      audible(project, c) &&
      assets.has(c.assetId) &&
      c.start + c.duration > start &&
      c.start < start + duration,
  )
  if (frames <= 0 || !clips.length) return null
  if (!Number.isFinite(duration) || duration > 3600) throw new Error('单次音频处理上限为 1 小时，请分段处理')

  const parts: BlobPart[] = [wavHeader(rate, channels, frames)]
  const cache = new Map<string, AudioBuffer | Wave | null>()
  const overBudget = () => new Error('同时混音的素材过大，请先精简音轨')
  let hasSound = false
  const chunk = rate * 20
  for (let pos = 0; pos < frames; pos += chunk) {
    signal?.throwIfAborted()
    const count = Math.min(chunk, frames - pos)
    const from = start + pos / rate
    const to = start + (pos + count) / rate
    const active = clips.filter((c) => c.start < to && c.start + c.duration > from)
    const needed = new Set(active.map((c) => c.assetId))
    for (const key of cache.keys()) if (!needed.has(key)) cache.delete(key)
    const ctx = new OfflineAudioContext(channels, count, rate)
    let memory = 0
    for (const id of needed) {
      if (!cache.has(id)) cache.set(id, await decode(assets.get(id)!, rate, signal))
      signal?.throwIfAborted()
      const audio = cache.get(id)
      if (audio && !('pcm' in audio)) memory += audio.length * audio.numberOfChannels * 4
      if (memory > 512 * MiB) throw overBudget()
    }
    for (const c of active) {
      const audio = cache.get(c.assetId)
      if (!audio) continue
      if ('pcm' in audio) memory += Math.min(count, c.duration * rate) * audio.channels * c.speed * 4
      if (memory > 512 * MiB) throw overBudget()
      await schedule(ctx, audio, c, from, to)
      signal?.throwIfAborted()
    }
    const pcm = new DataView(new ArrayBuffer(count * channels * 2))
    if (memory > 0) {
      const mixed = await ctx.startRendering()
      signal?.throwIfAborted()
      for (let ch = 0; ch < channels; ch++) {
        const samples = mixed.getChannelData(ch)
        for (let i = 0; i < count; i++) {
          const v = Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32768)))
          if (v) hasSound = true
          pcm.setInt16((i * channels + ch) * 2, v, true)
        }
      }
    }
    parts.push(new Blob([pcm]))
    if (pos + count < frames) await new Promise((resolve) => setTimeout(resolve, 0))
  }
  return hasSound ? new Blob(parts, { type: 'audio/wav' }) : null
}
