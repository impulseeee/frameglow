import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { ArrowRight, Check, Crop, Focus, LoaderCircle, RotateCcw, Scan, X } from 'lucide-react'
import { clamp, type Asset, type Clip } from './model'
import './crop.css'

type Area = Clip['crop']
type Props = {
  asset: Asset
  clip: Clip
  time: number
  apply: (crop: Area, ratio?: string) => void
  close: () => void
}

const presets = ['自由', '原始', '16:9', '9:16', '1:1', '4:3', '3:4', '2.35:1']
const grips = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']
const sides = { left: '左', right: '右', top: '上', bottom: '下' } as const
const full = { left: 0, top: 0, right: 0, bottom: 0 }
const minimum = 4
const widthOf = (area: Area) => 100 - area.left - area.right
const heightOf = (area: Area) => 100 - area.top - area.bottom

function aspect(name: string, original: number) {
  if (name === '自由') return 0
  if (name === '原始') return original
  const [w, h] = name.split(':').map(Number)
  return w / h
}

function box(x: number, y: number, w: number, h: number): Area {
  const left = clamp(x, 0, 100 - w),
    top = clamp(y, 0, 100 - h)
  return { left, top, right: Math.max(0, 100 - left - w), bottom: Math.max(0, 100 - top - h) }
}

// Distance and margins are percentages of the source image. For a locked aspect,
// ratio is the target width/height divided by the source width/height.
function resize(area: Area, grip: string, dx: number, dy: number, ratio: number): Area {
  const w = widthOf(area),
    h = heightOf(area)
  if (grip === 'move') return box(area.left + dx, area.top + dy, w, h)
  const sx = grip.includes('e') ? 1 : grip.includes('w') ? -1 : 0
  const sy = grip.includes('s') ? 1 : grip.includes('n') ? -1 : 0
  if (!ratio) {
    const { left, top, right, bottom } = area
    return {
      left: sx < 0 ? clamp(left + dx, 0, 100 - right - minimum) : left,
      top: sy < 0 ? clamp(top + dy, 0, 100 - bottom - minimum) : top,
      right: sx > 0 ? clamp(right - dx, 0, 100 - left - minimum) : right,
      bottom: sy > 0 ? clamp(bottom - dy, 0, 100 - top - minimum) : bottom,
    }
  }
  // Fix the opposite corner or edge center, then grow within the source bounds.
  const anchorX = area.left + ((1 - sx) * w) / 2
  const anchorY = area.top + ((1 - sy) * h) / 2
  const room = (anchor: number, sign: number) =>
    sign > 0 ? 100 - anchor : sign < 0 ? anchor : 2 * Math.min(anchor, 100 - anchor)
  const limit = Math.min(room(anchorX, sx), room(anchorY, sy) * ratio)
  const proposed = sx && (!sy || Math.abs(dx) >= Math.abs(dy) * ratio) ? w + sx * dx : (h + sy * dy) * ratio
  const newWidth = clamp(proposed, Math.min(limit, Math.max(minimum, minimum * ratio)), limit)
  const newHeight = newWidth / ratio
  return box(anchorX - ((1 - sx) * newWidth) / 2, anchorY - ((1 - sy) * newHeight) / 2, newWidth, newHeight)
}

function Margin({
  label,
  value,
  max,
  change,
}: {
  label: string
  value: number
  max: number
  change: (value: number) => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <label className="crop-margin">
      <span>{label}</span>
      <input
        type="number"
        aria-label={label + '侧裁剪百分比'}
        min={0}
        max={max}
        step={0.1}
        value={draft ?? +value.toFixed(2)}
        onChange={(e) => {
          setDraft(e.target.value)
          if (e.target.value !== '' && e.target.valueAsNumber >= 0 && e.target.valueAsNumber <= max)
            change(e.target.valueAsNumber)
        }}
        onBlur={(e) => {
          const n = e.target.valueAsNumber
          if (draft !== null && Number.isFinite(n)) change(clamp(n, 0, max))
          setDraft(null)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
        }}
      />
      <span>%</span>
    </label>
  )
}

type Drag = {
  id: number
  x: number
  y: number
  width: number
  height: number
  grip: string
  area: Area
}

export default function CropDialog({ asset, clip, time, apply, close }: Props) {
  const [area, setArea] = useState(clip.crop)
  const [preset, setPreset] = useState('自由')
  const [sync, setSync] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState(false)
  const [previewWidth, setPreviewWidth] = useState(0)
  const dialog = useRef<HTMLDivElement>(null)
  const board = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)
  const sourceRatio = asset.width / asset.height
  const ratio = aspect(preset, sourceRatio) / sourceRatio
  const linkedRatio = preset.includes(':') ? preset : undefined
  const w = widthOf(area),
    h = heightOf(area)
  const size = { left: area.left + '%', top: area.top + '%', width: w + '%', height: h + '%' }
  const commit = () => apply(area, sync ? linkedRatio : undefined)
  const center = () => setArea(box((100 - w) / 2, (100 - h) / 2, w, h))

  useLayoutEffect(() => {
    const prev = document.activeElement
    const container = board.current!
    const measure = () =>
      setPreviewWidth(Math.min(container.clientWidth, container.clientHeight * sourceRatio))
    const observer = new ResizeObserver(measure)
    observer.observe(container)
    measure()
    dialog.current?.focus()
    return () => {
      observer.disconnect()
      if (prev instanceof HTMLElement) prev.focus({ preventScroll: true })
    }
  }, [sourceRatio])

  function choose(name: string) {
    setPreset(name)
    if (name === '自由') return
    const q = aspect(name, sourceRatio) / sourceRatio
    const nextWidth = Math.min(100, q * 100)
    const nextHeight = Math.min(100, 100 / q)
    setArea(box(area.left + (w - nextWidth) / 2, area.top + (h - nextHeight) / 2, nextWidth, nextHeight))
  }

  function start(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0 || drag.current || !(e.target instanceof HTMLElement)) return
    const grip = e.target.dataset.grip
    if (!grip) return
    e.preventDefault()
    e.currentTarget.focus({ preventScroll: true })
    const rect = e.currentTarget.getBoundingClientRect()
    drag.current = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      width: rect.width,
      height: rect.height,
      area,
      grip,
    }
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  function move(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    const dx = ((e.clientX - d.x) * 100) / d.width
    const dy = ((e.clientY - d.y) * 100) / d.height
    setArea(resize(d.area, d.grip, dx, dy, ratio))
  }

  function keys(e: KeyboardEvent<HTMLDivElement>) {
    e.stopPropagation()
    if (e.key === 'Escape') close()
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') commit()
    if (e.key === 'Tab') {
      const controls = dialog.current!.querySelectorAll<HTMLElement>(
        'input:enabled,button:enabled,[tabindex="0"]',
      )
      const first = controls[0],
        last = controls[controls.length - 1]
      if (e.shiftKey && (e.target === first || e.target === dialog.current)) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && e.target === last) {
        e.preventDefault()
        first.focus()
      }
    }
    if (!(e.target instanceof HTMLInputElement) && e.key.startsWith('Arrow')) {
      e.preventDefault()
      const step = e.shiftKey ? 1000 : 100
      const dx = (e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0) / asset.width
      const dy = (e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0) / asset.height
      setArea(resize(area, 'move', dx, dy, ratio))
    }
  }

  return (
    <div
      className="crop-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-label="裁剪画面"
        className="crop-dialog"
        tabIndex={-1}
        onKeyDown={keys}
      >
        <div className="crop-top">
          <Crop />
          <h2>裁剪画面</h2>
          <span title={asset.name}>{asset.name}</span>
          <button type="button" aria-label="关闭裁剪" title="关闭" onClick={close}>
            <X />
          </button>
        </div>
        <div className="crop-work">
          <div className="crop-stage">
            <div className="crop-board" ref={board}>
              <div
                className="crop-image"
                tabIndex={0}
                aria-label="裁剪区域，方向键移动"
                style={{ width: previewWidth, height: previewWidth / sourceRatio }}
                onPointerDown={start}
                onPointerMove={move}
                onLostPointerCapture={() => {
                  drag.current = null
                }}
              >
                <div className="crop-source">
                  {asset.kind === 'image' ? (
                    <img
                      src={asset.src}
                      alt={asset.name}
                      draggable={false}
                      onLoad={() => setLoaded(true)}
                      onError={() => setError(true)}
                    />
                  ) : (
                    <video
                      src={asset.src}
                      muted
                      playsInline
                      preload="auto"
                      poster={asset.thumb || undefined}
                      onLoadedMetadata={(e) => {
                        const local = clamp(time - clip.start, 0, Math.max(clip.duration - 0.01, 0))
                        const video = e.currentTarget
                        video.currentTime = clamp(
                          clip.offset + local * clip.speed,
                          0,
                          Math.max(0, video.duration - 0.01),
                        )
                      }}
                      onLoadedData={() => setLoaded(true)}
                      onError={() => setError(true)}
                    />
                  )}
                  <div className="crop-shade" style={size} />
                </div>
                {!loaded && !error && <LoaderCircle className="crop-spinner" />}
                {error && <p className="crop-error">无法加载素材预览</p>}
                <div className="crop-window" data-grip="move" style={size}>
                  {grips.map((grip) => (
                    <div key={grip} className={'crop-grip grip-' + grip} data-grip={grip} />
                  ))}
                </div>
              </div>
            </div>
            <div className="crop-dimensions">
              <span>
                {asset.width} × {asset.height}
              </span>
              <ArrowRight />
              <strong>
                {Math.round((asset.width * w) / 100)} × {Math.round((asset.height * h) / 100)}
              </strong>
            </div>
          </div>
          <div className="crop-options">
            <h3>裁剪比例</h3>
            <div className="crop-presets">
              {presets.map((name) => {
                const factor = aspect(name, sourceRatio)
                return (
                  <button
                    key={name}
                    type="button"
                    aria-pressed={name === preset}
                    onClick={() => choose(name)}
                  >
                    <span>
                      {name === '自由' ? (
                        <Scan />
                      ) : (
                        <i style={{ width: Math.min(26, 20 * factor), height: Math.min(20, 26 / factor) }} />
                      )}
                    </span>
                    {name}
                  </button>
                )
              })}
            </div>
            <label className="crop-sync" data-disabled={!linkedRatio}>
              <input
                type="checkbox"
                disabled={!linkedRatio}
                checked={sync && !!linkedRatio}
                onChange={(e) => setSync(e.target.checked)}
              />
              <span>
                <Check />
              </span>
              同步调整画布比例
            </label>
            <div className="crop-heading">
              <h3>裁剪边距</h3>
              <button type="button" title="将裁剪区域居中" onClick={center}>
                <Focus />
                居中
              </button>
            </div>
            <div className="crop-values">
              {(Object.keys(sides) as (keyof Area)[]).map((k) => (
                <Margin
                  key={k}
                  label={sides[k]}
                  value={area[k]}
                  max={Math.max(0, area[k] + (k === 'left' || k === 'right' ? w : h) - minimum)}
                  change={(value) => {
                    if (value === area[k]) return
                    setPreset('自由')
                    setArea({ ...area, [k]: value })
                  }}
                />
              ))}
            </div>
            <small>拖动画框调整位置，拖动边角缩放。手动修改边距会切换为自由裁剪。</small>
          </div>
        </div>
        <div className="crop-actions">
          <button
            type="button"
            onClick={() => {
              setPreset('自由')
              setArea(full)
              setSync(false)
            }}
          >
            <RotateCcw />
            重置
          </button>
          <button type="button" onClick={close}>
            取消
          </button>
          <button type="button" className="crop-apply" onClick={commit}>
            应用裁剪
          </button>
        </div>
      </div>
    </div>
  )
}
