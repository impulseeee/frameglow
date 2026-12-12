import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import {
  Brush,
  Droplets,
  Eraser,
  Eye,
  Grid2X2,
  Hand,
  LoaderCircle,
  Minus,
  Plus,
  Redo2,
  RotateCcw,
  Undo2,
  X,
} from 'lucide-react'
import { type Asset, clamp } from './model'
import './retouch.css'

type Props = { asset: Asset; apply: (file: File) => void; close: () => void }
type Tool = 'pen' | 'mosaic' | 'blur' | 'restore'
type Point = { x: number; y: number }
type Tile = Point & { data: ImageData }
type Change = Map<number, Tile>
type Surface = CanvasRenderingContext2D
type Stroke = {
  id: number
  point: Point
  radius: number
  tool: Tool
  patch: Change
  paint: string | HTMLImageElement | HTMLCanvasElement
}
const tools = [
  ['pen', '画笔', Brush],
  ['mosaic', '马赛克', Grid2X2],
  ['blur', '局部模糊', Droplets],
  ['restore', '橡皮擦', Eraser],
] as const
const swatches = ['#ff514b', '#ffcf38', '#39e6c6', '#6398ff', '#c795ff', '#ffffff', '#14151a']
const tileSize = 160
const maxBytes = 72 * 1024 * 1024
const transparent = new WeakSet<Surface>()

// Only store the tiles a gesture touched. Swapping their contents makes redo
// lossless and avoids keeping a full-resolution bitmap for every brush stroke.
function capture(ctx: Surface, patch: Change, a: Point, b: Point, radius: number) {
  const { width, height } = ctx.canvas
  const start = (n: number) => Math.max(0, Math.floor((n - radius - 2) / tileSize) * tileSize)
  const right = Math.min(width, Math.max(a.x, b.x) + radius + 2)
  const bottom = Math.min(height, Math.max(a.y, b.y) + radius + 2)
  for (let y = start(Math.min(a.y, b.y)); y < bottom; y += tileSize) {
    for (let x = start(Math.min(a.x, b.x)); x < right; x += tileSize) {
      const key = y * width + x
      if (patch.has(key)) continue
      const data = ctx.getImageData(x, y, Math.min(tileSize, width - x), Math.min(tileSize, height - y))
      if (!transparent.has(ctx)) {
        for (let i = 3; i < data.data.length; i += 4) {
          if (data.data[i] !== 255) {
            transparent.add(ctx)
            break
          }
        }
      }
      patch.set(key, { x, y, data })
    }
  }
}

function bytes(change: Change) {
  let total = 0
  for (const tile of change.values()) total += tile.data.data.byteLength
  return total
}

function makePaint(ctx: Surface, image: HTMLImageElement, tool: Tool, color: string, level: number) {
  if (tool === 'pen') return color
  if (tool === 'restore') return image
  // Sample once per gesture, before drawing, so repeated movements of the pen
  // never feed the same stroke back into the filter.
  const { width, height } = ctx.canvas
  const sample = document.createElement('canvas')
  const scale = tool === 'mosaic' ? level : Math.max(1, level / 2, Math.max(width, height) / 2048)
  sample.width = Math.max(1, Math.round(width / scale))
  sample.height = Math.max(1, Math.round(height / scale))
  const g = sample.getContext('2d')!
  g.imageSmoothingQuality = 'high'
  g.drawImage(ctx.canvas, 0, 0, sample.width, sample.height)
  if (tool === 'blur') {
    // Two edge-clamped box passes on the reduced image also work on browsers
    // without CanvasRenderingContext2D.filter.
    const pixels = g.getImageData(0, 0, sample.width, sample.height)
    const d = pixels.data,
      tmp = new Uint8ClampedArray(d.length)
    const w = sample.width,
      h = sample.height
    for (let pass = 0; pass < 2; pass++) {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = 4 * (y * w + x)
          const left = x === 0 ? i : i - 4,
            right = x === w - 1 ? i : i + 4
          for (let c = 0; c < 4; c++) tmp[i + c] = (d[left + c] + d[i + c] + d[right + c]) / 3
        }
      }
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = 4 * (y * w + x)
          const top = y === 0 ? i : i - w * 4,
            bottom = y === h - 1 ? i : i + w * 4
          for (let c = 0; c < 4; c++) d[i + c] = (tmp[top + c] + tmp[i + c] + tmp[bottom + c]) / 3
        }
      }
    }
    g.putImageData(pixels, 0, 0)
  }
  return sample
}

function draw(ctx: Surface, stroke: Stroke, to: Point) {
  const { point: from, radius, patch, tool, paint } = stroke
  capture(ctx, patch, from, to, radius)
  ctx.save()
  ctx.beginPath()
  if (from.x === to.x && from.y === to.y) ctx.arc(to.x, to.y, radius, 0, Math.PI * 2)
  else {
    const angle = Math.atan2(to.y - from.y, to.x - from.x)
    ctx.arc(from.x, from.y, radius, angle + Math.PI / 2, angle + Math.PI * 1.5)
    ctx.arc(to.x, to.y, radius, angle - Math.PI / 2, angle + Math.PI / 2)
    ctx.closePath()
  }
  if (typeof paint === 'string') {
    ctx.fillStyle = paint
    ctx.fill()
  } else {
    // A single clipped draw keeps edge pixels intact. Clearing them first
    // would apply the coverage mask twice and leave rings on the original.
    ctx.clip()
    // Copy the original alpha as well on transparent source tiles.
    if (tool === 'restore' && transparent.has(ctx)) ctx.globalCompositeOperation = 'copy'
    ctx.imageSmoothingEnabled = tool === 'blur'
    ctx.drawImage(paint, 0, 0, ctx.canvas.width, ctx.canvas.height)
  }
  ctx.restore()
  stroke.point = to
}

function Setting({
  label,
  value,
  min,
  max,
  set,
}: {
  label: string
  value: number
  min: number
  max: number
  set: (v: number) => void
}) {
  const fill = ((value - min) / (max - min)) * 100
  return (
    <label className="rt-slider">
      <span>{label}</span>
      <output>{value} px</output>
      <input
        type="range"
        min={min}
        max={max}
        value={value}
        aria-label={label}
        style={{ background: `linear-gradient(to right,#39e6c6 ${fill}%,#555961 ${fill}%)` }}
        onChange={(e) => set(e.currentTarget.valueAsNumber)}
      />
    </label>
  )
}

export default function RetouchDialog({ asset, apply, close }: Props) {
  const { width, height } = asset
  const short = Math.min(width, height)
  const maxSize = clamp(Math.round(short * 0.5), 24, 1024)
  const [tool, setTool] = useState<Tool>('pen')
  const [sizes, setSizes] = useState<Record<Tool, number>>({
    pen: clamp(Math.round(short * 0.035), 3, maxSize),
    restore: clamp(Math.round(short * 0.1), 6, maxSize),
    mosaic: clamp(Math.round(short * 0.14), 8, maxSize),
    blur: clamp(Math.round(short * 0.14), 8, maxSize),
  })
  const size = sizes[tool]
  const [block, setBlock] = useState(clamp(Math.round(short * 0.022), 5, 72))
  const [blur, setBlur] = useState(clamp(Math.round(short * 0.02), 5, 54))
  const [color, setColor] = useState(swatches[0])
  const [loaded, setLoaded] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [compare, setCompare] = useState(false)
  const [zoom, setZoom] = useState(1)
  const [hand, setHand] = useState(false)
  const [fit, setFit] = useState(1)
  const [history, setHistory] = useState({ back: 0, forward: 0 })
  const dialog = useRef<HTMLDialogElement>(null)
  const board = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const original = useRef<HTMLImageElement>(null)
  const pointer = useRef<HTMLDivElement>(null)
  const stroke = useRef<Stroke | null>(null)
  const pan = useRef<{ id: number; x: number; y: number } | null>(null)
  const undo = useRef<Change[]>([])
  const redo = useRef<Change[]>([])
  const ratio = fit * zoom
  const context = () => canvas.current!.getContext('2d', { willReadFrequently: true })!

  useLayoutEffect(() => {
    const el = dialog.current!,
      area = board.current!
    el.showModal()
    const measure = () => setFit(Math.min(area.clientWidth / width, area.clientHeight / height))
    const observer = new ResizeObserver(measure)
    observer.observe(area)
    measure()
    return () => {
      observer.disconnect()
      el.close()
    }
  }, [height, width])

  function initialize() {
    try {
      const ctx = context()
      ctx.drawImage(original.current!, 0, 0, width, height)
      ctx.getImageData(0, 0, 1, 1)
      setLoaded(true)
    } catch {
      setError('暂时无法编辑这张图片，请尝试较小尺寸的图片。')
    }
  }
  function report() {
    setHistory({ back: undo.current.length, forward: redo.current.length })
    setCompare(false)
  }
  function saveChange(patch: Change) {
    if (!patch.size) return
    redo.current.length = 0
    undo.current.push(patch)
    let total = undo.current.reduce((sum, edit) => sum + bytes(edit), 0)
    while (undo.current.length > 1 && (total > maxBytes || undo.current.length > 120))
      total -= bytes(undo.current.shift()!)
    report()
  }
  function step(forward: boolean) {
    if (saving || stroke.current) return
    const [from, to] = forward ? [redo.current, undo.current] : [undo.current, redo.current]
    const patch = from.pop()
    if (!patch) return
    const ctx = context()
    for (const tile of patch.values()) {
      const { x, y, data } = tile
      tile.data = ctx.getImageData(x, y, data.width, data.height)
      ctx.putImageData(data, x, y)
    }
    to.push(patch)
    report()
  }
  function reset() {
    if (stroke.current) return
    const ctx = context(),
      all = new Map<number, Tile>()
    capture(ctx, all, { x: 0, y: 0 }, { x: width, y: height }, 0)
    ctx.clearRect(0, 0, width, height)
    ctx.drawImage(original.current!, 0, 0, width, height)
    saveChange(all)
  }
  function point(e: PointerEvent<HTMLCanvasElement>) {
    const box = e.currentTarget.getBoundingClientRect()
    const x = e.clientX - box.left,
      y = e.clientY - box.top
    const cursor = pointer.current!
    cursor.style.transform = `translate3d(${x}px,${y}px,0) translate(-50%,-50%)`
    cursor.style.visibility =
      x >= 0 && y >= 0 && x < box.width && y < box.height && !hand && !compare ? 'visible' : 'hidden'
    return { x: clamp((x * width) / box.width, 0, width), y: clamp((y * height) / box.height, 0, height) }
  }
  function down(e: PointerEvent<HTMLCanvasElement>) {
    if (e.button !== 0 || stroke.current || pan.current || !loaded || saving) return
    if (hand) {
      pan.current = {
        id: e.pointerId,
        x: e.clientX + board.current!.scrollLeft,
        y: e.clientY + board.current!.scrollTop,
      }
    } else {
      if (compare) return
      const ctx = context(),
        p = point(e)
      stroke.current = {
        id: e.pointerId,
        point: p,
        radius: size / 2,
        tool,
        patch: new Map(),
        paint: makePaint(ctx, original.current!, tool, color, tool === 'mosaic' ? block : blur),
      }
      draw(ctx, stroke.current, p)
    }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  function move(e: PointerEvent<HTMLCanvasElement>) {
    if (pan.current?.id === e.pointerId) {
      board.current!.scrollLeft = pan.current.x - e.clientX
      board.current!.scrollTop = pan.current.y - e.clientY
      return
    }
    const p = point(e)
    if (stroke.current?.id === e.pointerId) draw(context(), stroke.current, p)
  }
  function end(e: PointerEvent<HTMLCanvasElement>) {
    if (stroke.current?.id === e.pointerId) {
      saveChange(stroke.current.patch)
      stroke.current = null
    }
    if (pan.current?.id === e.pointerId) pan.current = null
    if (e.pointerType !== 'mouse') pointer.current!.style.visibility = 'hidden'
  }
  function magnify(next: number) {
    const area = board.current!
    const scale = clamp(next, 1, 8)
    const x = (area.scrollLeft + area.clientWidth / 2) / area.scrollWidth
    const y = (area.scrollTop + area.clientHeight / 2) / area.scrollHeight
    setZoom(scale)
    if (scale === 1) setHand(false)
    requestAnimationFrame(() => {
      area.scrollLeft = area.scrollWidth * x - area.clientWidth / 2
      area.scrollTop = area.scrollHeight * y - area.clientHeight / 2
    })
  }
  function keys(e: KeyboardEvent<HTMLDialogElement>) {
    e.stopPropagation()
    if (!(e.metaKey || e.ctrlKey)) return
    const key = e.key.toLowerCase()
    if (key === 'z' || key === 'y') {
      e.preventDefault()
      step(key === 'y' || e.shiftKey)
    }
  }
  function commit() {
    if (!loaded || saving || stroke.current) return
    setSaving(true)
    setError('')
    canvas.current!.toBlob((blob) => {
      if (!dialog.current?.open) return
      if (!blob) {
        setError('生成图片失败，请检查浏览器可用内存。')
        setSaving(false)
        return
      }
      const name = asset.name.replace(/\.[^./]+$/, '').replace(/_精修$/, '') + '_精修.png'
      apply(new File([blob], name, { type: 'image/png' }))
    }, 'image/png')
  }
  return (
    <dialog
      ref={dialog}
      className="rt-dialog"
      aria-label="图片精修"
      onKeyDown={keys}
      onCancel={(e) => {
        e.preventDefault()
        if (!saving) close()
      }}
    >
      <div className="rt-title">
        <Brush />
        <h2>图片精修</h2>
        <span title={asset.name}>{asset.name}</span>
        <button type="button" title="关闭" aria-label="关闭精修" disabled={saving} onClick={close}>
          <X />
        </button>
      </div>
      <div className="rt-body">
        <div className="rt-stage">
          <div className="rt-toolbar">
            <button
              type="button"
              title="撤销 (Ctrl + Z)"
              aria-label="撤销笔画"
              disabled={!history.back || saving}
              onClick={() => step(false)}
            >
              <Undo2 />
            </button>
            <button
              type="button"
              title="重做 (Ctrl + Shift + Z)"
              aria-label="重做笔画"
              disabled={!history.forward || saving}
              onClick={() => step(true)}
            >
              <Redo2 />
            </button>
            <button
              type="button"
              className="rt-preview"
              title="对比原图"
              disabled={!loaded}
              aria-pressed={compare}
              onClick={() => setCompare(!compare)}
            >
              <Eye />
              {compare ? '查看效果' : '查看原图'}
            </button>
            <button
              type="button"
              title="移动视图"
              aria-pressed={hand}
              disabled={zoom === 1}
              onClick={() => setHand(!hand)}
            >
              <Hand />
            </button>
            <button type="button" title="缩小" disabled={zoom === 1} onClick={() => magnify(zoom / 1.5)}>
              <Minus />
            </button>
            <button type="button" title="适应窗口" className="rt-fit" onClick={() => magnify(1)}>
              {zoom === 1 ? '适应' : Math.round(zoom * 100) + '%'}
            </button>
            <button type="button" title="放大" disabled={zoom === 8} onClick={() => magnify(zoom * 1.5)}>
              <Plus />
            </button>
          </div>
          <div className="rt-board" ref={board}>
            <div className="rt-center">
              <div className="rt-photo" style={{ width: width * ratio, height: height * ratio }}>
                <img
                  ref={original}
                  alt={asset.name}
                  src={asset.src}
                  draggable={false}
                  hidden={!compare}
                  onLoad={initialize}
                  onError={() => setError('原图加载失败，请重新导入图片。')}
                />
                <canvas
                  ref={canvas}
                  width={width}
                  height={height}
                  aria-label="精修画布"
                  className={hand ? 'rt-pan' : compare ? 'rt-inactive' : ''}
                  style={{ opacity: compare ? 0 : 1 }}
                  onPointerDown={down}
                  onPointerMove={move}
                  onLostPointerCapture={end}
                  onPointerUp={end}
                  onPointerCancel={end}
                  onPointerLeave={() => {
                    pointer.current!.style.visibility = 'hidden'
                  }}
                />
                <div
                  ref={pointer}
                  className="rt-cursor"
                  style={{ width: size * ratio, height: size * ratio }}
                />
              </div>
            </div>
          </div>
          <div className="rt-dim">
            {error ? (
              <span role="alert">{error}</span>
            ) : !loaded ? (
              '正在加载图片…'
            ) : (
              <>
                {compare ? '原图' : '编辑预览'}　{width} × {height}
              </>
            )}
          </div>
        </div>
        <div className="rt-settings">
          <h3>修图工具</h3>
          <div className="rt-tools">
            {tools.map(([id, label, Icon]) => (
              <button
                type="button"
                key={id}
                aria-pressed={tool === id && !hand}
                onClick={() => {
                  setTool(id)
                  setHand(false)
                  setCompare(false)
                }}
              >
                <Icon />
                {label}
              </button>
            ))}
          </div>
          <Setting
            label="画笔大小"
            value={size}
            min={1}
            max={maxSize}
            set={(v) => setSizes({ ...sizes, [tool]: v })}
          />
          {tool === 'pen' && (
            <div className="rt-palette">
              <label>
                画笔颜色<span>{color.toUpperCase()}</span>
                <input
                  type="color"
                  aria-label="画笔颜色"
                  value={color}
                  onChange={(e) => setColor(e.target.value)}
                />
              </label>
              <div>
                {swatches.map((c) => (
                  <button
                    type="button"
                    key={c}
                    title={c}
                    aria-label={'颜色 ' + c}
                    aria-pressed={color === c}
                    style={{ backgroundColor: c }}
                    onClick={() => setColor(c)}
                  />
                ))}
              </div>
            </div>
          )}
          {tool === 'mosaic' && <Setting label="色块大小" value={block} min={3} max={90} set={setBlock} />}
          {tool === 'blur' && <Setting label="模糊半径" value={blur} min={2} max={80} set={setBlur} />}
          <p>
            {hand
              ? '拖动画面可查看放大后的细节。选择修图工具继续编辑。'
              : tool === 'restore'
                ? '涂抹需要还原的区域，恢复原图细节。'
                : '在图片上拖动即可涂抹。用橡皮擦可局部恢复原图。'}
          </p>
        </div>
      </div>
      <div className="rt-footer">
        <button type="button" disabled={!history.back || saving} onClick={reset}>
          <RotateCcw />
          恢复原图
        </button>
        <button type="button" disabled={saving} onClick={close}>
          取消
        </button>
        <button type="button" className="rt-apply" disabled={!loaded || saving} onClick={commit}>
          {saving && <LoaderCircle />}
          {saving ? '正在生成' : '应用修图'}
        </button>
      </div>
    </dialog>
  )
}
