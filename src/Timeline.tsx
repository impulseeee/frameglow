import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import {
  Scissors,
  Trash2,
  Copy,
  Crop,
  Mic,
  Magnet,
  Minus,
  Plus,
  Scan,
  ScanLine,
  Music,
  Type,
  LockKeyhole,
  LockKeyholeOpen,
  Eye,
  EyeOff,
  Volume2,
  VolumeX,
  Film,
  Captions,
} from 'lucide-react'
import { clamp, replaceMain, valueAt, type AnimKey, type Asset, type Clip, type TimelineProps } from './model'
import './timeline.css'

const timeLabel = (value: number, precise = false) => {
  const centis = Math.round(Math.max(0, value) * 100)
  const pad = (v: number) => String(v).padStart(2, '0')
  return (
    pad(Math.floor(centis / 6000)) +
    ':' +
    pad(Math.floor(centis / 100) % 60) +
    (precise ? '.' + pad(centis % 100) : '')
  )
}

function Tool({
  label,
  action,
  children,
  active,
  disabled,
}: {
  label: string
  action: () => void
  children: ReactNode
  active?: boolean
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      onClick={action}
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      className={active ? 'tl-on' : ''}
    >
      {children}
    </button>
  )
}

const intervals = [
  0.04, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 20, 30, 45, 60, 120, 180, 300, 600, 900, 1200, 1800, 3600, 7200,
]

// Tile by viewport so a long recording remains cheap to scrub at high zoom.
const Ruler = memo(function Ruler({
  pps,
  width,
  viewport,
  page,
}: {
  pps: number
  width: number
  viewport: number
  page: number
}) {
  const minGap = clamp(viewport / 11, 49, 80)
  const interval = intervals.find((v) => v * pps >= minGap) || Math.ceil(minGap / pps)
  const unit = pps * interval
  const first = Math.max(0, Math.floor(((page - 1) * viewport) / unit))
  const last = Math.floor(Math.min((page + 2) * viewport, width + 0.001) / unit)
  const marks = []
  for (let i = first; i <= last; i++) {
    const x = i * unit
    const label = timeLabel(i * interval, interval < 1)
    marks.push(
      <div
        className="tl-mark"
        key={i}
        style={{
          left: x,
          transform: i === 0 ? undefined : x > width - 22 ? 'translateX(-100%)' : 'translateX(-50%)',
        }}
      >
        {label}
      </div>,
    )
  }
  return (
    <>
      <div className="tl-ticks" style={{ '--unit': unit + 'px' } as CSSProperties} />
      {marks}
    </>
  )
})

function TransitionIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinejoin="round" aria-hidden>
      <path d="M2 6 22 18V6L2 18Z" />
    </svg>
  )
}

/** Fit the first view to the project, then anchor the playhead during zoom. */
function useTimeScale(duration: number, time: number) {
  const scroll = useRef<HTMLDivElement>(null)
  const label = useRef<HTMLDivElement>(null)
  const lane = useRef<HTMLDivElement>(null)
  const [viewport, setViewport] = useState(800)
  const [zoom, setZoom] = useState(() => (window.innerWidth < 560 && duration > 16 ? 53 : 38))
  const [page, setPage] = useState(0)
  const span = Math.max(duration, duration > 0 ? 1 : 10)
  const maxFactor = Math.max(12, Math.min((span * 420) / viewport, 4000000 / viewport))
  const factor = zoom > 38 ? maxFactor ** ((zoom - 38) / 62) : 3 ** ((zoom - 38) / 38)
  const pps = (viewport * factor) / span
  const width = Math.max(viewport, Math.ceil(viewport * factor))
  const previous = useRef({ pps, time })
  const padding = 6

  useLayoutEffect(() => {
    const el = scroll.current!
    const measure = () => setViewport(Math.max(12, el.clientWidth - label.current!.offsetWidth - padding * 2))
    measure()
    const resize = new ResizeObserver(measure)
    resize.observe(label.current!)
    resize.observe(el)
    return () => resize.disconnect()
  }, [])

  useLayoutEffect(() => {
    const el = scroll.current!
    const old = previous.current
    const x = time * pps
    if (pps !== old.pps) {
      const anchor = time * old.pps - el.scrollLeft
      el.scrollLeft = x - (anchor < 0 || anchor > viewport ? viewport / 2 : anchor)
    } else if (time !== old.time && (x < el.scrollLeft || x > el.scrollLeft + viewport)) {
      el.scrollLeft = x - viewport / 6
    }
    previous.current = { pps, time }
  }, [pps, time, viewport])

  const setScale = (v: number) => setZoom(clamp(v, 0, 100))
  const onScroll = () => setPage(Math.floor(scroll.current!.scrollLeft / viewport))
  const fromClient = (x: number) => (x - lane.current!.getBoundingClientRect().left) / pps
  return { pps, width, viewport, page, padding, zoom, scroll, lane, label, setScale, onScroll, fromClient }
}

type Handle = 'start' | 'end' | 'move'
interface Preview {
  clip: Clip
  guide?: number
  reorder?: number
  handle: Handle
}
const kinds = ['text', 'subtitle', 'overlay', 'video', 'audio'] as const
const trackLabels = { text: '文本', subtitle: '字幕', overlay: '叠加', video: '视频', audio: '音频' }
const trackIcons = { text: Type, subtitle: Captions, overlay: Film, video: Film, audio: Music }
const kindOf = (key: string) => kinds.find((k) => key.startsWith(k)) || 'text'
const minSeconds = 0.1
const byStart = (a: Clip, b: Clip) => a.start - b.start
const endOf = (clip: Clip) => clip.start + clip.duration

function groupTracks(clips: Clip[]) {
  const map = new Map<string, Clip[]>([
    ['text1', []],
    ['video', []],
    ['audio1', []],
  ])
  for (const item of clips) {
    if (!map.has(item.track)) map.set(item.track, [])
    map.get(item.track)!.push(item)
  }
  const tracks = Array.from(map, ([id, items]) => {
    const kind = kindOf(id)
    const number = Number(id.slice(kind.length)) || 1
    return {
      id,
      kind,
      number,
      name: trackLabels[kind] + (kind === 'subtitle' ? '' : ' ' + number),
      items: items.sort(byStart),
    }
  })
  return tracks.sort((a, b) => kinds.indexOf(a.kind) - kinds.indexOf(b.kind) || a.number - b.number)
}

const builtInPeaks = new Map<string, number[]>()
const Waveform = memo(function Waveform({
  asset,
  width,
  offset,
  length,
}: {
  asset: Asset
  width: number
  offset: number
  length: number
}) {
  const { src, duration: total } = asset
  const [source, setSource] = useState<{ src: string; data: number[] }>()
  const peaks = asset.peaks ?? (source?.src === src ? source.data : undefined)
  useEffect(() => {
    if (asset.peaks || !/^\/demo\/(breeze|road|night)\.mp3$/.test(src)) return
    const cached = builtInPeaks.get(src)
    if (cached) {
      setSource({ src, data: cached })
      return
    }
    const controller = new AbortController()
    fetch(src.replace('.mp3', '.json'), { signal: controller.signal })
      .then((response) => response.json())
      .then((data) => {
        if (!Array.isArray(data)) return
        builtInPeaks.set(src, data)
        setSource({ src, data })
      })
      .catch(() => {}) // An unavailable thumbnail shouldn't block audio editing.
    return () => controller.abort()
  }, [src, asset.peaks])
  if (!peaks?.length || !total) return null
  const count = clamp(Math.floor(width / 2.27), 1, 4096)
  const step = (peaks.length * length) / total / count
  const from = (peaks.length * offset) / total
  const strokes: string[] = []
  for (let i = 0; i < count; i++) {
    let peak = 0
    for (let j = Math.floor(from + i * step); j < from + (i + 1) * step; j++) {
      peak = Math.max(peak, peaks[j] || 0)
    }
    const h = clamp(Math.round(peak ** 1.65 * 18), 1, 19)
    strokes.push('M' + (i + 0.5) + ' ' + (20 - h) + 'v' + h * 2)
  }
  return (
    <svg className="tl-wave" viewBox={'0 0 ' + count + ' 40'} preserveAspectRatio="none" aria-hidden>
      <path style={{ strokeWidth: 0.74 }} d={strokes.join('')} stroke="#40efd0" strokeWidth=".64" />
    </svg>
  )
})

const ClipContents = memo(function ClipContents({
  clip,
  asset,
  width,
  showFrames,
}: {
  clip: Clip
  asset?: Asset
  width: number
  showFrames: boolean
}) {
  const video = clip.kind === 'video' || clip.kind === 'image'
  if (video && showFrames && asset?.thumb) {
    return (
      <div
        className="tl-film"
        style={{
          backgroundImage: 'url("' + asset.thumb + '")',
          backgroundSize: width > 340 ? 'auto 100%' : 'cover',
          backgroundPosition: width > 340 ? 'left center' : 'center',
        }}
      />
    )
  }
  const audio = clip.kind === 'audio'
  const Icon = audio ? Music : video ? Film : clip.kind === 'subtitle' ? Captions : Type
  return (
    <>
      {audio && asset && (
        <Waveform asset={asset} width={width} offset={clip.offset} length={clip.duration * clip.speed} />
      )}
      <div className="tl-clip-title">
        <Icon />
        <span>{asset?.name || clip.text}</span>
      </div>
    </>
  )
})

function nearestDelta(points: number[], starts: number[], range: number) {
  let gap = 0
  let guide: number | undefined
  for (const start of starts) {
    for (const point of points) {
      const delta = point - start
      if (Math.abs(delta) < range) {
        gap = delta
        range = Math.abs(delta)
        guide = point
      }
    }
  }
  return { gap, guide }
}

// Drag updates stay local. Commit at pointer-up so one undo reverses one edit.
function dragPreview(
  source: Clip,
  handle: Handle,
  delta: number,
  track: string,
  siblings: Clip[],
  asset: Asset | undefined,
  points: number[],
  range: number,
  pointer: number,
): Preview {
  const clip = { ...source, track }
  const start = source.start
  const end = endOf(source)
  const main = source.track === 'video'
  const media = source.kind === 'video' || source.kind === 'audio'
  const minDuration = Math.min(source.duration, minSeconds)
  if (handle === 'move' && main) {
    const without = siblings.filter((c) => c.id !== source.id)
    const index = without.filter((c) => {
      const center = c.start + c.duration / 2
      return delta < 0 ? pointer > center : pointer >= center
    }).length
    const guide =
      siblings[index]?.id === source.id
        ? source.start
        : (without[index]?.start ?? endOf(siblings[siblings.length - 1]))
    clip.start = clamp(start + delta, 0, endOf(siblings[siblings.length - 1]) - source.duration)
    return { clip, guide, handle, reorder: index }
  }
  const targets =
    handle === 'move' ? [start + delta, end + delta] : [(handle === 'start' ? start : end) + delta]
  const { gap, guide } = nearestDelta(points, targets, range)
  delta += gap
  let left = 0
  let right = Infinity
  if (!main) {
    for (const c of siblings) {
      if (c.id === clip.id) continue
      if (endOf(c) <= start + 0.0001) left = Math.max(endOf(c), left)
      else if (c.start >= end - 0.0001) right = Math.min(c.start, right)
    }
  }
  if (handle === 'start') {
    // Left trims on the main track are followed by a ripple to close the gap.
    const earliest = media ? start - source.offset / source.speed : -Infinity
    clip.start = clamp(start + delta, main ? earliest : Math.max(left, earliest), end - minDuration)
    clip.duration = end - clip.start
    if (media) clip.offset = Math.max(0, source.offset + (clip.start - start) * source.speed)
  } else if (handle === 'end') {
    const max = media && asset ? (asset.duration - source.offset) / source.speed : Infinity
    clip.duration = clamp(source.duration + delta, minDuration, Math.min(max, right - source.start))
  } else {
    // Find the closest legal gap, allowing one clip to cross its neighbours.
    const target = Math.max(0, start + delta)
    let cursor = 0
    let distance = Infinity
    for (const item of siblings) {
      if (item.id === source.id) continue
      if (item.start - cursor >= source.duration - 0.0001) {
        const candidate = clamp(target, cursor, item.start - source.duration)
        if (Math.abs(candidate - target) < distance) {
          clip.start = candidate
          distance = Math.abs(candidate - target)
        }
      }
      cursor = Math.max(cursor, endOf(item))
    }
    if (Math.max(0, cursor - target) < distance) clip.start = Math.max(cursor, target)
  }
  const aligned =
    guide !== undefined && (Math.abs(guide - clip.start) < 0.001 || Math.abs(guide - endOf(clip)) < 0.001)
  return { clip, guide: aligned ? guide : undefined, handle }
}

// Keep keyframes anchored to their source frames, including interpolated trim points.
function trimKeys(source: Clip, result: Clip) {
  const start = result.start - source.start
  const end = start + result.duration
  const keys: Clip['keys'] = {}
  for (const key of Object.keys(source.keys) as AnimKey[]) {
    const points = source.keys[key]
    if (!points?.length) continue
    const frames = points
      .filter((f) => f.time >= start && f.time <= end)
      .map((f) => ({ ...f, time: f.time - start }))
    if (points[0].time < start && (!frames.length || frames[0].time > 0.001))
      frames.unshift({ time: 0, value: valueAt(source, key, start) })
    if (
      points[points.length - 1].time > end &&
      (!frames.length || frames[frames.length - 1].time < result.duration - 0.001)
    )
      frames.push({ time: result.duration, value: valueAt(source, key, end) })
    keys[key] = frames
  }
  return {
    ...result,
    keys,
    fadeIn: Math.min(result.fadeIn, result.duration),
    fadeOut: Math.min(result.fadeOut, result.duration),
  }
}

function commitDrag(clips: Clip[], main: Clip[], change: Preview) {
  const { reorder } = change
  const source = clips.find((c) => c.id === change.clip.id)!
  const clip = change.handle === 'move' ? change.clip : trimKeys(source, change.clip)
  if (clip.track !== 'video') return clips.map((c) => (c.id === clip.id ? clip : c))
  const ordered = main.filter((c) => c.id !== clip.id)
  const index = reorder ?? main.findIndex((c) => c.id === clip.id)
  ordered.splice(index, 0, clip)
  return replaceMain(clips, ordered)
}

type Pointer = ReactPointerEvent<HTMLDivElement>
interface Gesture {
  pointerId: number
  move: (e: Pointer) => void
  release?: (e: Pointer) => void
}

export default function Timeline(props: TimelineProps) {
  const { project, time, duration, selected, select, seek, edit } = props
  const { clips, tracks } = project
  const [snap, setSnap] = useState(true)
  const [showFrames, setFrames] = useState(true)
  const [preview, setPreview] = useState<Preview>()
  const gesture = useRef<Gesture | null>(null)
  const selectedElement = useRef<HTMLDivElement | null>(null)
  const groups = useMemo(() => groupTracks(clips), [clips])
  const assets = useMemo(() => new Map(project.assets.map((a) => [a.id, a])), [project.assets])
  const scale = useTimeScale(duration, time)
  const { pps, width, viewport, page, padding, zoom, setScale, fromClient } = scale
  const playX = clamp(time * pps, 0, width)
  const locked = !selected || tracks[selected.track]?.locked
  const canCrop = selected && (selected.kind === 'image' || selected.kind === 'video')
  const main = groups.find((g) => g.kind === 'video')!.items
  const markers = useMemo(
    () => [...new Set(Object.values(selected?.keys ?? {}).flatMap((frames) => frames.map((f) => f.time)))],
    [selected?.keys],
  )

  // Reveal newly added tracks below the fold without moving the whole editor.
  useLayoutEffect(() => {
    const el = scale.scroll.current
    const clip = selectedElement.current
    if (!el || !clip || !scale.label.current) return
    const area = el.getBoundingClientRect()
    const top = scale.label.current.getBoundingClientRect().bottom
    const rect = clip.getBoundingClientRect()
    if (rect.top < top) el.scrollTop -= top - rect.top + 4
    else if (rect.bottom > area.top + el.clientHeight)
      el.scrollTop += rect.bottom - area.top - el.clientHeight + 4
  }, [selected?.id, selected?.track, scale.scroll, scale.label])

  const toggle = (id: string, key: 'locked' | 'hidden') => {
    const track = tracks[id] || { locked: false, hidden: false }
    edit({ tracks: { ...tracks, [id]: { ...track, [key]: !track[key] } } })
  }

  function startGesture(event: Pointer, move: Gesture['move'], release?: Gesture['release']) {
    if (!event.isPrimary || event.button !== 0) return
    const el = scale.scroll.current!
    el.setPointerCapture(event.pointerId)
    gesture.current = { pointerId: event.pointerId, move, release }
  }
  function endGesture(event: Pointer) {
    if (gesture.current?.pointerId !== event.pointerId) return
    if (event.type === 'pointerup') gesture.current.release?.(event)
    gesture.current = null
    setPreview(undefined)
  }
  function scrub(event: Pointer) {
    if (!event.isPrimary || event.button !== 0) return
    const move = (e: Pointer) => seek(clamp(fromClient(e.clientX), 0, duration))
    startGesture(event, move)
    move(event)
  }

  function grab(event: Pointer, source: Clip) {
    event.stopPropagation()
    if (!event.isPrimary || event.button !== 0) return
    if (tracks[source.track]?.locked) {
      props.notify('请先解锁轨道')
      return
    }
    select(source.id)
    const initialX = event.clientX
    const initialTime = fromClient(initialX)
    const handle = ((event.target as HTMLElement).dataset.handle as Handle) || 'move'
    const points = [0, time]
    for (const item of clips) {
      if (item.id !== source.id) points.push(item.start, endOf(item))
    }
    let change: Preview | undefined
    const move = (e: Pointer) => {
      if (!change && Math.abs(e.clientX - initialX) < 3) return
      const pointer = fromClient(e.clientX)
      let track = source.track
      if (handle === 'move' && source.track !== 'video') {
        const destination = document
          .elementFromPoint(e.clientX, e.clientY)
          ?.closest<HTMLElement>('[data-track]')?.dataset.track
        if (destination && kindOf(destination) === kindOf(track) && !tracks[destination]?.locked)
          track = destination
      }
      const siblings = groups.find((g) => g.id === track)!.items
      change = dragPreview(
        source,
        handle,
        pointer - initialTime,
        track,
        siblings,
        assets.get(source.assetId),
        points,
        snap && !e.altKey ? 7 / pps : 0,
        pointer,
      )
      setPreview(change)
    }
    startGesture(event, move, (e) => {
      if (!change) {
        seek(clamp(fromClient(e.clientX), source.start, endOf(source) - 0.001))
        return
      }
      const updated = commitDrag(clips, main, change)
      const result = updated.find((c) => c.id === source.id)!
      if (
        result.start !== source.start ||
        result.duration !== source.duration ||
        result.track !== source.track
      ) {
        edit({ clips: updated })
        seek(clamp(time, result.start, endOf(result) - 0.001))
      }
    })
  }

  function locate() {
    if (!selected) return
    seek(selected.start)
    scale.scroll.current!.scrollLeft = Math.max(0, selected.start * pps - viewport / 3)
  }

  return (
    <section
      className="tl"
      aria-label="时间线"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('assetid')) {
          e.preventDefault()
          e.dataTransfer.dropEffect = 'copy'
        }
      }}
      onDrop={(e) => {
        const id = e.dataTransfer.getData('assetId')
        if (id) {
          e.preventDefault()
          e.stopPropagation()
          props.addAsset(id)
        }
      }}
    >
      <div className="tl-toolbar" role="toolbar" aria-label="剪辑工具">
        <Tool label="分割" action={props.split} disabled={locked}>
          <Scissors />
        </Tool>
        <Tool label="删除" action={props.remove} disabled={locked}>
          <Trash2 />
        </Tool>
        <Tool label="复制片段" action={props.duplicate} disabled={locked}>
          <Copy />
        </Tool>
        <Tool label="裁剪" action={props.crop} disabled={locked || !canCrop}>
          <Crop />
        </Tool>
        <i className="tl-divider" />
        <Tool label="录音" action={props.record}>
          <Mic />
        </Tool>
        <i className="tl-divider" />
        <Tool label="定位到选中片段" action={locate} disabled={!selected}>
          <ScanLine style={{ transform: 'rotate(90deg)' }} />
        </Tool>
        <Tool label="自动吸附" action={() => setSnap(!snap)} active={snap}>
          <Magnet style={{ transform: 'rotate(-45deg)' }} fill={snap ? 'currentColor' : 'none'} />
        </Tool>
        <Tool
          label={showFrames ? '隐藏缩略图' : '显示缩略图'}
          action={() => setFrames(!showFrames)}
          active={!showFrames}
        >
          <Film style={{ transform: 'rotate(90deg)' }} />
        </Tool>
        <div className="tl-zoom">
          <Tool label="缩小时间线" action={() => setScale(zoom - 9)} disabled={!zoom}>
            <Minus />
          </Tool>
          <input
            type="range"
            min={0}
            max={100}
            value={zoom}
            aria-label="时间线缩放"
            style={{ '--progress': zoom + '%' } as CSSProperties}
            onChange={(e) => setScale(+e.currentTarget.value)}
          />
          <Tool label="放大时间线" action={() => setScale(zoom + 9)} disabled={zoom === 100}>
            <Plus />
          </Tool>
        </div>
        <i className="tl-divider" />
        <Tool label="适应时间线" action={() => setScale(38)}>
          <Scan />
        </Tool>
      </div>

      <div
        className="tl-scroll"
        ref={scale.scroll}
        onScroll={scale.onScroll}
        onPointerMove={(e) => gesture.current?.pointerId === e.pointerId && gesture.current.move(e)}
        onPointerUp={endGesture}
        onPointerCancel={endGesture}
        onLostPointerCapture={endGesture}
      >
        <div className="tl-sheet" style={{ width: 'calc(var(--tl-head) + ' + (width + padding * 2) + 'px)' }}>
          <div className="tl-row tl-ruler">
            <div className="tl-track-head" ref={scale.label} />
            <div
              className="tl-lane"
              ref={scale.lane}
              style={{ marginInline: padding }}
              onPointerDown={scrub}
              role="slider"
              tabIndex={0}
              aria-label="播放位置"
              aria-valuemin={0}
              aria-valuemax={duration}
              aria-valuenow={time}
              aria-valuetext={timeLabel(time, true)}
              onKeyDown={(e) => {
                const next: Record<string, number> = {
                  ArrowLeft: time - 1 / 30,
                  ArrowRight: time + 1 / 30,
                  Home: 0,
                  End: duration,
                }
                if (!(e.key in next)) return
                e.stopPropagation()
                e.preventDefault()
                seek(clamp(next[e.key], 0, duration))
              }}
            >
              <Ruler pps={pps} width={width} viewport={viewport} page={page} />
              <div className="tl-cursor" style={{ left: playX }} />
            </div>
          </div>
          {groups.map(({ id, kind, name, items }) => {
            const { locked: fixed, hidden } = tracks[id] || {}
            const Icon = trackIcons[kind]
            const Visibility = kind === 'audio' ? (hidden ? VolumeX : Volume2) : hidden ? EyeOff : Eye
            const label = kind === 'audio' ? (hidden ? '取消静音' : '静音') : hidden ? '显示' : '隐藏'
            const target = preview?.clip.track === id ? preview.clip : undefined
            const contents = preview
              ? items.filter((c) => c.id !== preview.clip.id).concat(target ? [target] : [])
              : items
            return (
              <div
                key={id}
                data-track={id}
                className={[
                  'tl-row',
                  'tl-' + kind,
                  kind === 'overlay' ? 'tl-video' : '',
                  kind === 'subtitle' ? 'tl-text tl-caption' : '',
                  fixed ? 'tl-locked' : '',
                  hidden ? 'tl-hidden' : '',
                ].join(' ')}
              >
                <div className="tl-track-head">
                  <Icon />
                  <span>{name}</span>
                  <Tool
                    label={(fixed ? '解锁' : '锁定') + name}
                    action={() => toggle(id, 'locked')}
                    active={!!fixed}
                  >
                    {fixed ? <LockKeyhole /> : <LockKeyholeOpen />}
                  </Tool>
                  <Tool label={label + name} action={() => toggle(id, 'hidden')} active={!!hidden}>
                    <Visibility />
                  </Tool>
                </div>
                <div className="tl-lane" style={{ marginInline: padding }} onPointerDown={scrub}>
                  {!items.length && kind === 'video' && !target && (
                    <span className="tl-empty">拖入视频或图片开始剪辑</span>
                  )}
                  {contents.map((clip) => {
                    const asset = assets.get(clip.assetId)
                    const active = selected?.id === clip.id
                    const dragging = preview?.clip.id === clip.id
                    const w = Math.max(2, clip.duration * pps - 3)
                    const title = asset?.name || clip.text
                    return (
                      <div
                        key={clip.id}
                        ref={active ? selectedElement : null}
                        style={{ left: clip.start * pps + 1, width: w }}
                        className={[
                          'tl-clip',
                          active ? 'tl-selected' : '',
                          dragging ? 'tl-dragging' : '',
                        ].join(' ')}
                        role="button"
                        aria-label={title}
                        aria-pressed={active}
                        aria-disabled={!!fixed}
                        tabIndex={fixed ? -1 : 0}
                        title={title + ' · ' + timeLabel(clip.duration, true)}
                        onPointerDown={(e) => grab(e, clip)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !fixed) {
                            select(clip.id)
                            seek(clip.start)
                          }
                        }}
                      >
                        <ClipContents clip={clip} asset={asset} width={w} showFrames={showFrames} />
                        {active &&
                          !dragging &&
                          markers.map(
                            (mark) =>
                              mark >= 0 &&
                              mark <= clip.duration && (
                                <span
                                  className="tl-keyframe"
                                  key={mark}
                                  style={{ left: clamp(mark * pps, 3, w - 4) }}
                                />
                              ),
                          )}
                        <i className="tl-grip" data-handle="start" title="拖动调整入点" />
                        <i className="tl-grip" data-handle="end" title="拖动调整出点" />
                        {dragging && preview && (
                          <span
                            className="tl-hint"
                            style={preview.handle === 'end' ? { right: 0 } : { left: 0 }}
                          >
                            {timeLabel(
                              preview.handle === 'move' ? (preview.guide ?? clip.start) : clip.duration,
                              true,
                            )}
                          </span>
                        )}
                      </div>
                    )
                  })}
                  {kind === 'video' &&
                    !preview &&
                    items.slice(0, -1).map((clip, index) => {
                      if (Math.min(clip.duration, items[index + 1].duration) * pps < 22) return null
                      const active = clip.transition && clip.transition !== 'none'
                      const title = active ? '编辑转场' : '添加转场'
                      return (
                        <button
                          type="button"
                          key={clip.id + '-transition'}
                          className={'tl-transition' + (active ? ' tl-on' : '')}
                          title={title}
                          aria-label={title}
                          disabled={!!fixed}
                          style={{
                            left:
                              endOf(clip) * pps +
                              (selected?.id === clip.id ? 8 : selected?.id === items[index + 1].id ? -8 : 0),
                          }}
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={() => props.transition(clip.id)}
                        >
                          <TransitionIcon />
                        </button>
                      )
                    })}
                </div>
              </div>
            )
          })}
          <div className="tl-playhead" style={{ marginLeft: padding + playX }} />
          {preview?.guide !== undefined && (
            <div
              className="tl-guide"
              style={{ left: 'var(--tl-head)', marginLeft: padding + preview.guide * pps }}
            />
          )}
        </div>
      </div>
    </section>
  )
}
