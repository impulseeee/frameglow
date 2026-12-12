import { useState, type ReactNode } from 'react'
import {
  AlignHorizontalJustifyStart,
  AlignHorizontalJustifyCenter,
  AlignHorizontalJustifyEnd,
  AlignVerticalJustifyStart,
  AlignVerticalJustifyCenter,
  AlignVerticalJustifyEnd,
  ChevronDown,
  ChevronRight,
  Diamond,
  RotateCcw,
  Pipette,
  FlipHorizontal2,
  FlipVertical2,
  Bold,
  Italic,
  TextAlignStart,
  TextAlignCenter,
  TextAlignEnd,
  LockKeyhole,
  MousePointer2,
  Circle,
  Square,
  Heart,
  CircleOff,
  Expand,
  Shrink,
  MoveRight,
  MoveVertical,
  Paintbrush,
  Sun,
  RotateCw,
  Activity,
  Crop,
  Captions,
  VolumeX,
} from 'lucide-react'
import { type AnimKey, type Clip, type InspectorProps, valueAt } from './model'
import './inspector.css'

function Panel({ title, reset, children }: { title: string; reset?: () => void; children: ReactNode }) {
  const [expanded, setExpanded] = useState(true)
  return (
    <section className="ins-panel">
      <div className="ins-heading">
        <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? <ChevronDown /> : <ChevronRight />}
          {title}
        </button>
        {reset && (
          <button
            type="button"
            className="ins-icon"
            title={'重置' + title}
            aria-label={'重置' + title}
            onClick={reset}
          >
            <RotateCcw />
          </button>
        )}
      </div>
      {expanded && <div className="ins-fields">{children}</div>}
    </section>
  )
}

type FieldProps = {
  label: string
  value: number
  min: number
  max: number
  step?: number
  unit?: string
  prefix?: string
  change: (value: number) => void
}

function Numeric({ label, value, min, max, step = 1, unit, prefix, change }: FieldProps) {
  const [draft, setDraft] = useState<string | null>(null)
  const normal = (n: number) => +Math.min(max, Math.max(min, Math.round(n / step) * step)).toFixed(4)
  return (
    <div className="ins-number">
      {prefix && <span>{prefix}</span>}
      <input
        type="number"
        aria-label={label}
        value={draft ?? +value.toFixed(3)}
        min={min}
        max={max}
        step={step}
        onChange={(event) => {
          const input = event.currentTarget
          setDraft(input.value)
          if (input.value !== '' && input.validity.valid && input.valueAsNumber !== value)
            change(input.valueAsNumber)
        }}
        onBlur={(event) => {
          const n = event.currentTarget.valueAsNumber
          if (draft !== null && Number.isFinite(n) && normal(n) !== value) change(normal(n))
          setDraft(null)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur()
        }}
      />
      {unit && <span>{unit}</span>}
    </div>
  )
}

type Marker = { active: boolean; toggle: () => void }

function Slider(props: FieldProps & { marker?: Marker; numericMin?: number; numericMax?: number }) {
  const { label, value, min, max, step = 1, change, marker } = props
  const progress = Math.max(0, Math.min(100, ((value - min) * 100) / (max - min)))
  const action = (marker?.active ? '移除' : '添加') + label + '关键帧'
  return (
    <div className={'ins-field ins-slider' + (marker ? ' ins-keyable' : '')}>
      <span>{label}</span>
      <input
        type="range"
        aria-label={label + '滑块'}
        min={min}
        max={max}
        step={step}
        value={value}
        style={{
          background: `linear-gradient(to right, var(--ins-accent) ${progress}%, #62656a ${progress}%)`,
        }}
        onChange={(e) => change(e.currentTarget.valueAsNumber)}
      />
      <Numeric {...props} min={props.numericMin ?? min} max={props.numericMax ?? max} />
      {marker && (
        <button
          className="ins-marker"
          aria-pressed={marker.active}
          type="button"
          title={action}
          aria-label={action}
          onClick={marker.toggle}
        >
          <Diamond fill={marker.active ? 'currentColor' : 'none'} />
        </button>
      )}
    </div>
  )
}

function Choice({
  label,
  value,
  change,
  options,
}: {
  label: string
  value: string
  change: (v: string) => void
  options: Record<string, string>
}) {
  return (
    <label className="ins-field ins-choice">
      <span>{label}</span>
      <span className="ins-select">
        <select aria-label={label} value={value} onChange={(e) => change(e.currentTarget.value)}>
          {Object.entries(options).map(([key, text]) => (
            <option key={key} value={key}>
              {text}
            </option>
          ))}
        </select>
        <ChevronDown />
      </span>
    </label>
  )
}

function Tabs<T extends string>({
  labels,
  current,
  change,
  primary = false,
}: {
  labels: readonly T[]
  current: string
  change: (next: T) => void
  primary?: boolean
}) {
  return (
    <div className={primary ? 'ins-tabs' : 'ins-segments'}>
      {labels.map((label) => (
        <button type="button" key={label} aria-pressed={label === current} onClick={() => change(label)}>
          {label}
        </button>
      ))}
    </div>
  )
}

function ColorField({
  label,
  value,
  change,
  swatches,
}: {
  label: string
  value: string
  change: (color: string) => void
  swatches?: string[]
}) {
  const Picker =
    typeof window === 'undefined'
      ? undefined
      : (
          window as Window & {
            EyeDropper?: new () => { open: () => Promise<{ sRGBHex: string }> }
          }
        ).EyeDropper
  return (
    <div className="ins-field">
      <span>{label}</span>
      <div className="ins-colors">
        <label className="ins-color">
          <input
            type="color"
            aria-label={label}
            title={'选择' + label}
            value={value}
            onChange={(e) => change(e.target.value)}
          />
          <span>{value.toUpperCase()}</span>
        </label>
        {swatches?.map((color) => (
          <button
            type="button"
            key={color}
            aria-label={label + color}
            className="ins-swatch"
            style={{ background: color }}
            aria-pressed={value.toLowerCase() === color}
            onClick={() => change(color)}
          />
        ))}
        {Picker && (
          <button
            type="button"
            aria-label="屏幕取色"
            title="屏幕取色"
            className="ins-pick"
            onClick={() =>
              new Picker()
                .open()
                .then(({ sRGBHex }) => change(sRGBHex))
                .catch(() => {})
            }
          >
            <Pipette />
          </button>
        )}
      </div>
    </div>
  )
}

function Toggle({ label, value, change }: { label: string; value: boolean; change: (v: boolean) => void }) {
  return (
    <div className="ins-toggle">
      <span>{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={value}
        aria-label={label}
        onClick={() => change(!value)}
      >
        <span />
      </button>
    </div>
  )
}

type Selection = InspectorProps & { selected: Clip }

const maskTypes = [
  ['none', '无', CircleOff],
  ['circle', '圆形', Circle],
  ['rect', '矩形', Square],
  ['heart', '爱心', Heart],
  ['diamond', '菱形', Diamond],
] as const

const motions = [
  ['none', '无', CircleOff],
  ['fade', '淡入淡出', Sun],
  ['zoomIn', '放大', Expand],
  ['zoomOut', '缩小', Shrink],
  ['slide', '滑入', MoveRight],
  ['bounce', '弹跳', MoveVertical],
  ['spin', '旋转', RotateCw],
  ['pulse', '呼吸', Activity],
] as const

const modes = {
  'source-over': '正常',
  multiply: '正片叠底',
  screen: '滤色',
  overlay: '叠加',
  darken: '变暗',
  lighten: '变亮',
  'color-dodge': '颜色减淡',
  'color-burn': '颜色加深',
  'hard-light': '强光',
  'soft-light': '柔光',
  difference: '差值',
  exclusion: '排除',
  hue: '色相',
  saturation: '饱和度',
  color: '颜色',
  luminosity: '明度',
}

const adjustments = [
  ['brightness', '亮度', -100, 100],
  ['contrast', '对比度', -100, 100],
  ['saturation', '饱和度', -100, 100],
  ['warmth', '色温', -100, 100],
  ['hue', '色相', -180, 180],
  ['blur', '模糊', 0, 30],
] as const

const tabs = {
  video: ['画面', '音频', '变速', '动画', '调节'],
  image: ['画面', '时长', '动画', '调节'],
  audio: ['音频', '变速', '时长'],
  text: ['文本', '排版', '画面', '动画', '时长'],
  subtitle: ['字幕', '排版', '画面', '动画', '时长'],
  sticker: ['贴纸', '画面', '动画', '时长'],
}

const keys: AnimKey[] = ['scale', 'x', 'y', 'rotation', 'opacity']

function FramePanel({ selected: c, time, seek, update, width, height, project, retouch, crop }: Selection) {
  const [mode, setMode] = useState('基础')
  const asset = project.assets.find((a) => a.id === c.assetId)
  const relative = Math.min(Math.max(time - c.start, 0), Math.max(0, c.duration - 0.001))
  const at = (key: AnimKey) => valueAt(c, key, relative)
  const match = (frame: { time: number }) => Math.abs(frame.time - relative) < 1 / 60

  // Existing sequences keep their curves. Editing between keys inserts a new key
  // at the playhead instead of changing every frame of the clip.
  function modify(changes: Partial<Record<AnimKey, number>>, operation: 'set' | 'add' | 'remove' = 'set') {
    const next = { ...c.keys }
    const patch: Partial<Clip> = {}
    for (const key of keys) {
      const value = changes[key]
      if (value == null) continue
      const previous = c.keys[key] ?? []
      if (operation === 'set' && !previous.length) {
        patch[key] = value
        continue
      }
      const frames = previous.filter((f) => !match(f))
      if (operation !== 'remove') {
        frames.push({ time: previous.find(match)?.time ?? relative, value })
        frames.sort((a, b) => a.time - b.time)
      }
      if (frames.length) next[key] = frames
      else {
        delete next[key]
        patch[key] = value
      }
    }
    update({ ...patch, keys: next })
  }

  function marker(...names: AnimKey[]): Marker {
    const active = names.every((k) => c.keys[k]?.some(match))
    const toggle = () => {
      if (time < c.start || time >= c.start + c.duration) seek(c.start + relative)
      modify(Object.fromEntries(names.map((k) => [k, at(k)])), active ? 'remove' : 'add')
    }
    return { active, toggle }
  }

  function align(axis: 'x' | 'y', edge: -1 | 0 | 1) {
    let w = width,
      h = height
    if (asset?.width && asset.height) {
      const { left, right, top, bottom } = c.crop
      w = (asset.width * (100 - left - right)) / 100
      h = (asset.height * (100 - top - bottom)) / 100
      const fit = Math.min(width / w, height / h)
      w *= fit
      h *= fit
    } else if (c.text) {
      const measure = document.createElement('canvas').getContext('2d')!
      measure.font = `${c.italic ? 'italic ' : ''}${c.bold ? 'bold ' : ''}${c.size}px ${c.font}`
      measure.letterSpacing = c.spacing + 'px'
      const length = (s: string) => measure.measureText(s).width - c.spacing
      const lines: string[] = []
      for (const paragraph of c.text.split('\n')) {
        if (c.kind !== 'subtitle') {
          lines.push(paragraph)
          continue
        }
        let line = ''
        for (const letter of paragraph) {
          if (line && length(line + letter) > width * 0.91) {
            lines.push(line)
            line = ''
          }
          line += letter
        }
        lines.push(line)
      }
      w = Math.max(10, ...lines.map(length))
      h = lines.length * c.size * 1.22 * (c.font === 'Seaside' ? 0.76 : 1)
    }
    const r = (at('rotation') * Math.PI) / 180
    const dx = Math.abs(Math.cos(r)),
      dy = Math.abs(Math.sin(r))
    const span = axis === 'x' ? w * dx + h * dy : h * dx + w * dy
    const boundary = axis === 'x' ? width : height
    modify({ [axis]: Math.round((edge * (boundary - (span * at('scale')) / 100)) / 2) })
  }

  const placement = [
    ['左对齐', AlignHorizontalJustifyStart, () => align('x', -1)],
    ['水平居中', AlignHorizontalJustifyCenter, () => align('x', 0)],
    ['右对齐', AlignHorizontalJustifyEnd, () => align('x', 1)],
    ['水平翻转', FlipHorizontal2, () => update({ flipX: !c.flipX }), c.flipX],
    ['顶部对齐', AlignVerticalJustifyStart, () => align('y', -1)],
    ['垂直居中', AlignVerticalJustifyCenter, () => align('y', 0)],
    ['底部对齐', AlignVerticalJustifyEnd, () => align('y', 1)],
    ['垂直翻转', FlipVertical2, () => update({ flipY: !c.flipY }), c.flipY],
  ] as const
  const times = [...new Set(keys.flatMap((k) => c.keys[k]?.map((f) => f.time) ?? []))]
    .filter((t) => t <= c.duration)
    .sort((a, b) => a - b)
  const positionKey = marker('x', 'y')
  const positionHint = (positionKey.active ? '移除' : '添加') + '位置关键帧'
  return (
    <>
      {asset && <Tabs labels={['基础', '抠像', '蒙版']} current={mode} change={setMode} />}
      {mode === '基础' && (
        <>
          {c.kind === 'image' && (
            <div className="image-actions">
              <button className="ins-wide" onClick={retouch}>
                <Paintbrush />
                局部修图
              </button>
              <button className="ins-wide" onClick={crop}>
                <Crop />
                裁剪
              </button>
            </div>
          )}
          <Panel
            title="位置大小"
            reset={() =>
              update({
                x: 0,
                y: 0,
                scale: 100,
                rotation: 0,
                flipX: false,
                flipY: false,
                keys: c.keys.opacity ? { opacity: c.keys.opacity } : {},
              })
            }
          >
            <Slider
              label="缩放"
              value={at('scale')}
              unit="%"
              min={1}
              max={250}
              numericMax={1000}
              marker={marker('scale')}
              change={(scale) => modify({ scale })}
            />
            <div className="ins-field ins-position">
              <span>位置</span>
              {(['x', 'y'] as const).map((axis) => (
                <Numeric
                  key={axis}
                  label={axis.toUpperCase() + ' 位置'}
                  prefix={axis.toUpperCase()}
                  value={Math.round(at(axis))}
                  min={-10000}
                  max={10000}
                  change={(n) => modify({ [axis]: n })}
                />
              ))}
              <button
                type="button"
                className="ins-marker"
                title={positionHint}
                aria-label={positionHint}
                aria-pressed={positionKey.active}
                onClick={positionKey.toggle}
              >
                <Diamond fill={positionKey.active ? 'currentColor' : 'none'} />
              </button>
            </div>
            <Slider
              label="旋转"
              value={at('rotation')}
              unit="°"
              min={at('rotation') < 0 ? -360 : 0}
              max={360}
              numericMin={-360}
              marker={marker('rotation')}
              change={(rotation) => modify({ rotation })}
            />
            <div className="ins-align">
              {placement.map(([label, Icon, action, on]) => (
                <button
                  type="button"
                  key={label}
                  aria-label={label}
                  title={label}
                  aria-pressed={on}
                  onClick={action}
                >
                  <Icon />
                </button>
              ))}
            </div>
          </Panel>
          <Panel
            title="混合"
            reset={() => {
              const next = { ...c.keys }
              delete next.opacity
              update({ blend: 'source-over', opacity: 100, keys: next })
            }}
          >
            <Choice
              label="混合模式"
              value={c.blend}
              options={modes}
              change={(v) => update({ blend: v as Clip['blend'] })}
            />
            <div className="ins-opacity">
              <Slider
                label="不透明度"
                value={at('opacity')}
                min={0}
                max={100}
                unit="%"
                marker={marker('opacity')}
                change={(opacity) => modify({ opacity })}
              />
            </div>
          </Panel>
          {!!times.length && (
            <Panel title="关键帧">
              <div className="ins-times">
                {times.map((t) => (
                  <button
                    type="button"
                    key={t}
                    aria-pressed={match({ time: t })}
                    onClick={() => seek(c.start + t)}
                  >
                    <Diamond />
                    {t.toFixed(2)} 秒
                  </button>
                ))}
              </div>
              <small>点按时间跳转，点按已选中的菱形移除关键帧。</small>
            </Panel>
          )}
        </>
      )}
      {mode === '抠像' && (
        <Panel title="色度抠图" reset={() => update({ keyColor: '', tolerance: 30 })}>
          <Toggle
            label="启用抠像"
            value={!!c.keyColor}
            change={(on) => update({ keyColor: on ? '#00ff00' : '' })}
          />
          {c.keyColor && (
            <>
              <ColorField
                label="背景色"
                value={c.keyColor}
                swatches={['#00ff00', '#0000ff', '#ffffff']}
                change={(keyColor) => update({ keyColor })}
              />
              <Slider
                label="容差"
                value={c.tolerance}
                min={0}
                max={100}
                unit="%"
                change={(tolerance) => update({ tolerance })}
              />
            </>
          )}
          <small>移除画面中与所选颜色相近的部分，调高容差可扩大去除范围。</small>
        </Panel>
      )}
      {mode === '蒙版' && (
        <Panel title="蒙版形状" reset={() => update({ mask: 'none' })}>
          <div className="ins-presets">
            {maskTypes.map(([mask, label, Icon]) => (
              <button
                type="button"
                aria-pressed={c.mask === mask}
                key={mask}
                onClick={() => update({ mask })}
              >
                <Icon />
                {label}
              </button>
            ))}
          </div>
        </Panel>
      )}
    </>
  )
}

function Timing({ selected: c, project, update }: Selection) {
  const source = project.assets.find((a) => a.id === c.assetId)
  const bounded = source && source.kind !== 'image'
  const limit = bounded ? Math.min(86399.99, (source.duration - c.offset) / c.speed) : 86399.99
  return (
    <Panel title="片段时间">
      {c.track !== 'video' && (
        <div className="ins-field ins-time">
          <span>开始时间</span>
          <Numeric
            label="开始时间"
            unit="秒"
            min={0}
            max={86400}
            step={0.01}
            value={+c.start.toFixed(2)}
            change={(start) => update({ start })}
          />
        </div>
      )}
      <div className="ins-field ins-time">
        <span>持续时长</span>
        <Numeric
          label="持续时长"
          unit="秒"
          min={0.1}
          max={Math.max(0.1, limit)}
          step={0.01}
          value={+c.duration.toFixed(2)}
          change={(duration) =>
            update({
              duration,
              fadeIn: Math.min(c.fadeIn, duration),
              fadeOut: Math.min(c.fadeOut, duration),
            })
          }
        />
      </div>
      {bounded && (
        <div className="ins-field ins-time">
          <span>素材入点</span>
          <Numeric
            label="素材入点"
            unit="秒"
            min={0}
            max={Math.max(0, source.duration - 0.1 * c.speed)}
            step={0.01}
            value={+c.offset.toFixed(2)}
            change={(offset) =>
              update({
                offset,
                duration: Math.min(c.duration, (source.duration - offset) / c.speed),
              })
            }
          />
        </div>
      )}
      <small>结束时间　{(c.start + c.duration).toFixed(2)} 秒</small>
    </Panel>
  )
}

function Speed({ selected: c, update }: Selection) {
  function change(speed: number) {
    if (c.speed === speed) return
    const factor = c.speed / speed
    const next: Clip['keys'] = {}
    for (const key of keys) {
      const frames = c.keys[key]
      if (frames) next[key] = frames.map((f) => ({ time: f.time * factor, value: f.value }))
    }
    update({
      speed,
      duration: c.duration * factor,
      keys: next,
      fadeIn: c.fadeIn * factor,
      fadeOut: c.fadeOut * factor,
    })
  }
  return (
    <Panel title="常规变速" reset={() => change(1)}>
      <Slider label="速度" min={0.25} max={4} step={0.05} unit="×" value={c.speed} change={change} />
      <div className="ins-times ins-speeds">
        {[0.25, 0.5, 1, 1.5, 2, 4].map((rate) => (
          <button type="button" aria-pressed={rate === c.speed} key={rate} onClick={() => change(rate)}>
            {rate}×
          </button>
        ))}
      </div>
      <small>
        原始时长　{(c.duration * c.speed).toFixed(2)} 秒　　变速后　{c.duration.toFixed(2)} 秒
      </small>
    </Panel>
  )
}

function Sound({ selected: c, project, update }: Selection) {
  const silent = project.assets.find((a) => a.id === c.assetId)?.silent
  if (silent)
    return (
      <div className="ins-empty">
        <VolumeX />
        <p>此片段没有音轨</p>
        <small>可在「音频」中添加配乐或录音。</small>
      </div>
    )
  return (
    <Panel title="音量调节" reset={() => update({ volume: 100, fadeIn: 0, fadeOut: 0 })}>
      <Slider
        label="音量"
        min={0}
        max={200}
        unit="%"
        value={c.volume}
        change={(volume) => update({ volume })}
      />
      <Slider
        label="淡入"
        min={0}
        max={Math.min(60, c.duration)}
        step={0.1}
        unit="秒"
        value={c.fadeIn}
        change={(fadeIn) => update({ fadeIn })}
      />
      <Slider
        label="淡出"
        min={0}
        max={Math.min(60, c.duration)}
        step={0.1}
        unit="秒"
        value={c.fadeOut}
        change={(fadeOut) => update({ fadeOut })}
      />
    </Panel>
  )
}

function Typography({ selected: c, update, applyStyle, layout }: Selection & { layout: boolean }) {
  const name = tabs[c.kind][0]
  const style = [
    ['加粗', Bold, c.bold, () => update({ bold: !c.bold })],
    ['斜体', Italic, c.italic, () => update({ italic: !c.italic })],
    ['文本左对齐', TextAlignStart, c.align === 'left', () => update({ align: 'left' })],
    ['文本居中', TextAlignCenter, c.align === 'center', () => update({ align: 'center' })],
    ['文本右对齐', TextAlignEnd, c.align === 'right', () => update({ align: 'right' })],
  ] as const
  const fonts: Record<string, string> = {
    'sans-serif': '黑体',
    serif: '宋体',
    Seaside: 'Seaside 手写体',
    monospace: '等宽体',
    cursive: '手写体',
  }
  if (!Object.hasOwn(fonts, c.font)) fonts[c.font] = c.font
  return (
    <>
      {!layout && (
        <Panel title={name + '内容'}>
          <textarea
            aria-label={name + '内容'}
            rows={3}
            placeholder={'输入' + name}
            value={c.text}
            onChange={(e) => update({ text: e.target.value })}
          />
          {c.kind !== 'sticker' && (
            <Choice label="字体" options={fonts} value={c.font} change={(font) => update({ font })} />
          )}
          <Slider
            label={c.kind === 'sticker' ? '大小' : '字号'}
            min={8}
            max={512}
            value={c.size}
            change={(size) => update({ size })}
          />
          {c.kind !== 'sticker' && (
            <>
              <ColorField
                label="颜色"
                value={c.color}
                swatches={['#ffffff', '#000000', '#ffe653']}
                change={(color) => update({ color })}
              />
              <div className="ins-align ins-style">
                {style.map(([label, Icon, on, action]) => (
                  <button
                    type="button"
                    key={label}
                    aria-label={label}
                    title={label}
                    aria-pressed={on}
                    onClick={action}
                  >
                    <Icon />
                  </button>
                ))}
              </div>
            </>
          )}
        </Panel>
      )}
      {layout && (
        <Panel
          title="文字样式"
          reset={() =>
            update({
              spacing: 0,
              outline: 0,
              stroke: '#000000',
              shadow: false,
              background: '',
              flourish: false,
            })
          }
        >
          <Slider
            label="字间距"
            min={-5}
            max={100}
            value={c.spacing}
            change={(spacing) => update({ spacing })}
          />
          <Slider label="描边" min={0} max={32} value={c.outline} change={(outline) => update({ outline })} />
          {c.outline > 0 && (
            <ColorField
              label="描边色"
              value={c.stroke}
              swatches={['#ffffff', '#000000', '#f05454']}
              change={(stroke) => update({ stroke })}
            />
          )}
          <Toggle label="文字阴影" value={c.shadow} change={(shadow) => update({ shadow })} />
          <Toggle
            label="文字背景"
            value={!!c.background}
            change={(on) => update({ background: on ? '#101010' : '' })}
          />
          {!!c.background && (
            <ColorField
              label="背景色"
              value={c.background}
              swatches={['#ffffff', '#000000', '#ffe653']}
              change={(background) => update({ background })}
            />
          )}
          <Toggle
            label={c.font === 'Seaside' ? '装饰下划线' : '两侧装饰线'}
            value={c.flourish}
            change={(flourish) => update({ flourish })}
          />
        </Panel>
      )}
      {c.kind === 'subtitle' && (
        <button type="button" className="ins-wide" onClick={applyStyle}>
          <Captions />
          应用样式到全部字幕
        </button>
      )}
    </>
  )
}

function ClipInspector(props: Selection) {
  const { selected: c, project, update, seek, crop, edit } = props
  const [tab, setTab] = useState(tabs[c.kind][0])
  const track = project.tracks[c.track]
  if (track?.locked)
    return (
      <div className="ins-empty">
        <LockKeyhole />
        <p>轨道已锁定</p>
        <button
          type="button"
          className="ins-wide"
          onClick={() =>
            edit({
              tracks: { ...project.tracks, [c.track]: { ...track, locked: false } },
            })
          }
        >
          解锁轨道
        </button>
      </div>
    )
  return (
    <>
      <Tabs primary labels={tabs[c.kind]} current={tab} change={setTab} />
      <div className="ins-scroll" key={tab}>
        {tab === '画面' && <FramePanel {...props} />}
        {tab === '音频' && <Sound {...props} />}
        {tab === '变速' && <Speed {...props} />}
        {(tab === '时长' || (tab === '变速' && c.kind === 'video')) && <Timing {...props} />}
        {['文本', '字幕', '贴纸', '排版'].includes(tab) && <Typography {...props} layout={tab === '排版'} />}
        {tab === '动画' && (
          <Panel title="片段动画" reset={() => update({ animation: 'none' })}>
            <div className="ins-presets">
              {motions.map(([animation, label, Icon]) => (
                <button
                  type="button"
                  key={animation}
                  aria-pressed={c.animation === animation}
                  onClick={() => {
                    update({ animation })
                    if (animation !== 'none') seek(c.start + Math.min(0.22, c.duration / 4))
                  }}
                >
                  <Icon />
                  {label}
                </button>
              ))}
            </div>
          </Panel>
        )}
        {tab === '调节' && (
          <>
            <Panel
              title="基础调节"
              reset={() =>
                update({
                  brightness: 0,
                  contrast: 0,
                  saturation: 0,
                  warmth: 0,
                  hue: 0,
                  blur: 0,
                })
              }
            >
              {adjustments.map(([field, label, min, max]) => (
                <Slider
                  key={field}
                  label={label}
                  value={c[field]}
                  min={min}
                  max={max}
                  unit={field === 'hue' ? '°' : undefined}
                  change={(n) => update({ [field]: n })}
                />
              ))}
            </Panel>
            <Panel title="画布">
              <ColorField
                label="背景色"
                value={project.background}
                swatches={['#000000', '#ffffff', '#39e6c6']}
                change={(background) => edit({ background })}
              />
              <button type="button" className="ins-wide" onClick={crop}>
                <Crop />
                裁剪画面
              </button>
            </Panel>
          </>
        )}
      </div>
    </>
  )
}

export default function Inspector(props: InspectorProps) {
  const { selected, project, edit, duration } = props
  return (
    <aside className="inspector" aria-label="属性面板">
      {selected ? (
        <ClipInspector key={selected.id} {...props} selected={selected} />
      ) : (
        <div className="ins-scroll">
          <Panel title="项目信息">
            <div className="ins-field">
              <span>名称</span>
              <strong>{project.name}</strong>
            </div>
            <div className="ins-field">
              <span>比例</span>
              {project.ratio}
            </div>
            <div className="ins-field">
              <span>总时长</span>
              {duration.toFixed(2)} 秒
            </div>
            <ColorField
              label="背景色"
              value={project.background}
              swatches={['#000000', '#ffffff', '#39e6c6']}
              change={(background) => edit({ background })}
            />
          </Panel>
          <div className="ins-empty">
            <MousePointer2 />
            <small>在时间线上选择片段，编辑属性。</small>
          </div>
        </div>
      )}
    </aside>
  )
}
