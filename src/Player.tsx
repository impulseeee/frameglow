import { useRef, useEffect, useLayoutEffect, useState, type PointerEvent } from 'react'
import {
  SkipBack,
  SkipForward,
  Play,
  Pause,
  Volume2,
  VolumeX,
  Maximize,
  Minimize,
  ChevronDown,
  FolderPlus,
} from 'lucide-react'
import { type EditorProps, type Clip, clamp, timeString, valueAt, sizeOf, standardRatios } from './model'
import { Renderer } from './render'

type Props = EditorProps & {
  playing: boolean
  toggle: () => void
  master: number
  mute: () => void
  step: (n: number) => void
  open: () => void
  inspect: () => void
  move: (id: string, patch: Partial<Clip>) => void
}
export default function Player(p: Props) {
  const { project, time, playing, notify } = p
  const custom = !standardRatios.includes(project.ratio)
  const ratios = custom ? [project.ratio, ...standardRatios] : standardRatios
  const canvas = useRef<HTMLCanvasElement>(null),
    container = useRef<HTMLDivElement>(null)
  const engine = useRef<Renderer | null>(null)
  const drag = useRef<{ c: Clip; x: number; y: number; px: number; py: number } | null>(null)
  const [full, setFull] = useState(false)
  const [loaded, setLoaded] = useState(false)
  useLayoutEffect(() => {
    const renderer = new Renderer(canvas.current!)
    engine.current = renderer
    document.fonts
      .load('80px Seaside')
      .then(() => setLoaded(true))
      .catch(() => {})
    return () => renderer.dispose()
  }, [])
  useEffect(() => {
    let current = true
    engine.current!.draw(project, time, playing).catch((e) => {
      if (current) notify(e.message)
    })
    return () => {
      current = false
    }
  }, [project, time, playing, loaded, notify])
  useEffect(() => {
    const sync = () => setFull(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', sync)
    return () => document.removeEventListener('fullscreenchange', sync)
  }, [])
  function down(e: PointerEvent<HTMLCanvasElement>) {
    if (e.button !== 0) return
    const el = e.currentTarget,
      box = el.getBoundingClientRect()
    const id = engine.current?.hit(
      ((e.clientX - box.left) * el.width) / box.width,
      ((e.clientY - box.top) * el.height) / box.height,
    )
    const c = project.clips.find((a) => a.id === id)
    if (!c || project.tracks[c.track]?.locked) return
    p.select(c.id)
    if (playing) p.toggle()
    drag.current = {
      c,
      x: valueAt(c, 'x', time - c.start),
      y: valueAt(c, 'y', time - c.start),
      px: e.clientX,
      py: e.clientY,
    }
    el.setPointerCapture(e.pointerId)
  }
  function move(e: PointerEvent<HTMLCanvasElement>) {
    const d = drag.current
    if (!d || !e.currentTarget.hasPointerCapture(e.pointerId)) return
    const box = e.currentTarget.getBoundingClientRect()
    if (Math.hypot(e.clientX - d.px, e.clientY - d.py) < 2) return
    const x = Math.round(clamp(d.x + ((e.clientX - d.px) * p.width) / box.width, -p.width, p.width))
    const y = Math.round(clamp(d.y + ((e.clientY - d.py) * p.height) / box.height, -p.height, p.height))
    const keys = { ...d.c.keys },
      relative = time - d.c.start
    for (const k of ['x', 'y'] as const)
      if (keys[k]?.length)
        keys[k] = [
          ...keys[k]!.filter((f) => Math.abs(f.time - relative) > 0.017),
          { time: relative, value: k === 'x' ? x : y },
        ].sort((a, b) => a.time - b.time)
    p.move(d.c.id, { x, y, keys })
  }
  function fullscreen() {
    if (document.fullscreenElement) void document.exitFullscreen()
    else if (full) setFull(false)
    else if (container.current?.requestFullscreen)
      container.current.requestFullscreen().catch(() => setFull(true))
    else setFull(true)
  }
  const [fullBounds, setFullBounds] = useState({ width: 0, height: 0 })
  useLayoutEffect(() => {
    if (!full) return
    const element = canvas.current!.parentElement!
    const measure = () => {
      const s = Math.min(element.clientWidth / p.width, element.clientHeight / p.height)
      setFullBounds({ width: s * p.width, height: s * p.height })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [full, p.width, p.height])
  return (
    <section className={'player ' + (full ? 'expanded' : '')} ref={container}>
      <div className="player-label">播放器</div>
      <div className="stage">
        <canvas
          aria-label="视频预览"
          ref={canvas}
          {...sizeOf(project.ratio, 720)}
          style={{ aspectRatio: p.width + '/' + p.height, ...(full ? fullBounds : {}) }}
          onDoubleClick={p.inspect}
          onPointerDown={down}
          onPointerMove={move}
          onPointerCancel={() => (drag.current = null)}
          onPointerUp={() => (drag.current = null)}
        />
        {!p.duration && (
          <button className="empty start-file" onClick={p.open}>
            <FolderPlus />
            导入素材开始创作
          </button>
        )}
      </div>
      <div className="transport">
        <div className="time-code">
          <b>{timeString(time)}</b> <span>/</span> {timeString(p.duration)}
        </div>
        <div className="transport-main">
          <button title="上一帧" onClick={() => p.step(-1)}>
            <SkipBack fill="currentColor" />
          </button>
          <button title={playing ? '暂停' : '播放'} onClick={p.toggle} className="play">
            {playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
          </button>
          <button title="下一帧" onClick={() => p.step(1)}>
            <SkipForward fill="currentColor" />
          </button>
        </div>
        <div className="transport-right">
          <button title={p.master ? '预览静音' : '打开预览声音'} onClick={p.mute}>
            {p.master ? <Volume2 /> : <VolumeX />}
          </button>
          <label className="ratio">
            {custom ? '原始' : project.ratio}
            <ChevronDown />
            <select
              aria-label="画布比例"
              value={project.ratio}
              onChange={(e) => p.edit({ ratio: e.target.value })}
            >
              {ratios.map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
          <button title={full ? '退出全屏' : '全屏预览'} onClick={fullscreen}>
            {full ? <Minimize /> : <Maximize />}
          </button>
        </div>
      </div>
    </section>
  )
}
