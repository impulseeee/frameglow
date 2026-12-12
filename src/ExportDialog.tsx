import { useEffect, useRef, useState } from 'react'
import { Captions, CheckCircle2, CircleAlert, Download, Film, Image, Info, Music, X } from 'lucide-react'
import { active, durationOf, sizeOf, timeString, type Project } from './model'
import { Renderer } from './render'
import { encodeVideo } from './encoding'
import { mixSound } from './sound'
import { download, srt } from './io'
import './export.css'

const tabs = [
  ['video', '视频', Film],
  ['image', '图片', Image],
  ['audio', '音频', Music],
  ['subtitle', '字幕', Captions],
] as const
type Kind = (typeof tabs)[number][0]
type Quality = 'normal' | 'high'
type Props = { project: Project; time: number; close: () => void }
type ExportStatus = { label: string; percent?: number; frame?: number }
const sizeLabel = (n: number) =>
  n >= 1024 ** 2 ? (n / 1024 ** 2).toFixed(1) + ' MB' : Math.ceil(n / 1024) + ' KB'

function Options<T extends string | number>({
  label,
  options,
  value,
  change,
}: {
  label: string
  options: [T, string][]
  value: T
  change: (v: T) => void
}) {
  return (
    <div className="ex-row">
      <span>{label}</span>
      <div className="ex-options" role="group" aria-label={label}>
        {options.map(([key, text]) => (
          <button type="button" key={key} aria-pressed={value === key} onClick={() => change(key)}>
            {text}
          </button>
        ))}
      </div>
    </div>
  )
}

function imageBlob(canvas: HTMLCanvasElement, format: 'png' | 'jpeg', quality: Quality) {
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('图片生成失败，请降低分辨率后重试'))),
      'image/' + format,
      quality === 'high' ? 0.98 : 0.9,
    ),
  )
}

export default function ExportDialog({ project, time, close }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const preview = useRef<HTMLCanvasElement>(null)
  const job = useRef<AbortController | null>(null)
  const [kind, setKind] = useState<Kind>('video')
  const [name, setName] = useState(project.name)
  const [resolution, setResolution] = useState(720)
  const [fps, setFps] = useState(30)
  const [quality, setQuality] = useState<Quality>('normal')
  const [format, setFormat] = useState<'png' | 'jpeg'>('png')
  const [withAudio, setWithAudio] = useState(true)
  const [status, setStatus] = useState<ExportStatus | null>(null)
  const [result, setResult] = useState<Blob | null>(null)
  const [error, setError] = useState('')
  const [previewError, setPreviewError] = useState(false)
  const duration = durationOf(project)
  const current = project.clips.find(
    (c) => c.track === 'video' && active(c, Math.min(time, duration - 0.0001)),
  )
  const original = project.assets.find((a) => a.id === current?.assetId)
  const [rw, rh] = project.ratio.split(':').map(Number)
  const rawWidth =
    original && current
      ? Math.round((original.width * (100 - current.crop.left - current.crop.right)) / 100)
      : 0
  const rawHeight =
    original && current
      ? Math.round((original.height * (100 - current.crop.top - current.crop.bottom)) / 100)
      : 0
  const native =
    rawWidth > 0 &&
    rawHeight > 0 &&
    Math.abs(rawWidth / rawHeight - rw / rh) < 0.005 &&
    rawWidth * rawHeight <= 16777216 &&
    Math.max(rawWidth, rawHeight) <= 8192
  const [useSource, setUseSource] = useState(true)
  const atSource = kind === 'image' && native && useSource
  const { width, height } = atSource
    ? { width: rawWidth, height: rawHeight }
    : sizeOf(project.ratio, resolution)
  const frames = Math.ceil(duration * fps - 1e-7)
  const video = kind === 'video',
    image = kind === 'image',
    audio = kind === 'audio'
  const audioCount = project.clips.filter(
    (c) =>
      (c.kind === 'video' || c.kind === 'audio') &&
      c.volume > 0 &&
      !project.tracks[c.track]?.hidden &&
      project.assets.some((a) => a.id === c.assetId && !a.silent),
  ).length
  const subtitles = project.clips.filter((c) => c.kind === 'subtitle' && c.text.trim()).length
  const extension = video ? 'mp4' : image ? format : audio ? 'wav' : 'srt'
  const base = name
    .replace(/[\\/:*?"<>|]/g, '_')
    .trim()
    .replace(/\.+$/, '')
    .replace(/\.(mp4|jpe?g|png|wav|srt)$/i, '')
  const filename = base + '.' + extension
  const blocked = !duration
    ? '时间线还是空的，请先添加素材。'
    : !base
      ? '请输入文件名。'
      : (audio || video) && duration > 3600
        ? '单次导出最长 1 小时，请分段导出。'
        : audio && !audioCount
          ? '没有可用音轨，请先添加音频或取消静音。'
          : kind === 'subtitle' && !subtitles
            ? '暂无字幕，请在「字幕」中添加、导入或识别字幕。'
            : ''
  const details = video
    ? [
        ['时长', timeString(duration, false)],
        ['分辨率', width + ' × ' + height],
        ['总帧数', frames + ' 帧'],
      ]
    : image
      ? [
          ['当前帧', timeString(time)],
          ['尺寸', width + ' × ' + height],
          ['画幅', project.ratio],
        ]
      : audio
        ? [
            ['时长', timeString(duration, false)],
            ['音频片段', audioCount + ' 个'],
            ['文件大小', sizeLabel(44 + Math.round(duration * 44100) * 4)],
          ]
        : [
            ['时长', timeString(duration, false)],
            ['字幕数量', subtitles + ' 条'],
            ['字符编码', 'UTF-8'],
          ]
  const note = video
    ? '视频帧' +
      (withAudio && audioCount ? '和混合音轨' : '') +
      '将发送到本应用服务器编码。' +
      (withAudio && audioCount ? '本机无法解码的素材会上传提取音频。' : '')
    : image
      ? '保存播放头所在位置的画面，包括可见的字幕、文字和贴纸。'
      : audio
        ? '导出未静音的音轨和视频原声。本机无法解码的素材会上传到本应用服务器提取音频。'
        : '将所有字幕及时间码保存为独立文件。标题、贴纸和文字样式不包含在内。'

  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => {
      job.current?.abort()
      el.close()
    }
  }, [])

  const settings = !status && !result
  useEffect(() => {
    if (!preview.current) return
    const canvas = preview.current
    Object.assign(canvas, sizeOf(project.ratio, 270))
    const renderer = new Renderer(canvas)
    let disposed = false
    setPreviewError(false)
    void document.fonts.ready
      .then(() => (disposed ? undefined : renderer.draw(project, time)))
      .catch(() => {
        if (!disposed) setPreviewError(true)
      })
      .finally(() => renderer.dispose())
    return () => {
      disposed = true
      renderer.dispose()
    }
  }, [project, time])

  async function start() {
    if (blocked || job.current) return
    const controller = new AbortController()
    const { signal } = controller
    job.current = controller
    setError('')
    let renderer: Renderer | undefined
    try {
      let output: Blob
      if (kind === 'subtitle') {
        output = new Blob([srt(project.clips)], { type: 'application/x-subrip;charset=utf-8' })
      } else {
        let sound: Blob | null = null
        if (audio || (video && withAudio && audioCount > 0)) {
          setStatus({ label: '正在混合音频' })
          sound = await mixSound(project, 0, duration, 'export', signal)
          signal.throwIfAborted()
        }
        if (audio) {
          if (!sound) throw new Error('未检测到声音，请检查素材和轨道音量。')
          output = sound
        } else {
          setStatus({ label: image ? '正在生成图片' : '正在准备画面' })
          const canvas = document.createElement('canvas')
          Object.assign(canvas, { width, height })
          const painter = (renderer = new Renderer(canvas))
          await document.fonts.ready
          signal.throwIfAborted()
          if (image) {
            await painter.draw(project, time)
            signal.throwIfAborted()
            output = await imageBlob(canvas, format, quality)
          } else {
            let lastUpdate = -Infinity
            let frame = 0
            output = await encodeVideo({
              width,
              height,
              frames,
              fps,
              quality,
              audio: sound,
              signal,
              draw: async (index) => {
                await painter.draw(project, index / fps)
                signal.throwIfAborted()
                frame = index + 1
                return canvas
              },
              progress: (ratio) => {
                const now = performance.now()
                if (signal.aborted || (ratio < 0.95 && now - lastUpdate < 85)) return
                lastUpdate = now
                const label =
                  ratio >= 0.98
                    ? '正在接收文件'
                    : ratio >= 0.95
                      ? '正在封装视频'
                      : frame
                        ? '正在渲染视频'
                        : '正在准备编码'
                setStatus({ label, frame, percent: Math.floor(ratio * 100) })
              },
            })
          }
        }
      }
      signal.throwIfAborted()
      setResult(output)
      download(output, filename)
    } catch (err) {
      if (!signal.aborted) {
        setError(
          err instanceof Error && /[\u4e00-\u9fff]/.test(err.message)
            ? err.message
            : '导出失败，请检查网络和素材后重试。',
        )
      }
    } finally {
      renderer?.dispose()
      if (job.current === controller) {
        job.current = null
        setStatus(null)
      }
    }
  }

  function cancel() {
    job.current?.abort()
    job.current = null
    setStatus(null)
  }

  return (
    <dialog
      ref={dialog}
      className="ex-dialog"
      aria-labelledby="ex-title"
      onCancel={(e) => {
        e.preventDefault()
        if (!status) close()
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !status) close()
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (settings) void start()
        }}
        onChange={() => setError('')}
        onClick={() => {
          if (error) setError('')
        }}
      >
        <div className="ex-heading">
          <h2 id="ex-title">{result ? '导出完成' : status ? '正在导出' : '导出'}</h2>
          {!status && (
            <button type="button" aria-label="关闭导出窗口" className="ex-close" onClick={close}>
              <X size={19} />
            </button>
          )}
        </div>
        {settings && (
          <div role="group" aria-label="导出类型" className="ex-tabs">
            {tabs.map(([id, label, Icon]) => (
              <button type="button" key={id} aria-pressed={kind === id} onClick={() => setKind(id)}>
                <Icon size={17} />
                {label}
              </button>
            ))}
          </div>
        )}
        <div className="ex-body">
          <div className="ex-left">
            <div className="ex-thumb">
              <canvas ref={preview} aria-label="当前画面预览" hidden={previewError} />
              {previewError && <span>无法预览当前帧</span>}
            </div>
            <dl>
              {details.map(([key, value]) => (
                <div key={key}>
                  <dt>{key}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          </div>
          {settings ? (
            <div className="ex-settings">
              <label className="ex-row">
                <span>文件名</span>
                <span className="ex-name">
                  <input
                    type="text"
                    maxLength={80}
                    value={name}
                    aria-label="文件名"
                    placeholder="输入文件名"
                    onChange={(e) => setName(e.target.value)}
                  />
                  <span>.{extension}</span>
                </span>
              </label>
              {image ? (
                <Options<'png' | 'jpeg'>
                  label="格式"
                  value={format}
                  change={setFormat}
                  options={[
                    ['png', 'PNG'],
                    ['jpeg', 'JPEG'],
                  ]}
                />
              ) : (
                <div className="ex-row">
                  <span>格式</span>
                  <strong>{video ? 'MP4  ·  H.264' : audio ? 'WAV  ·  PCM 16 位' : 'SRT  ·  SubRip'}</strong>
                </div>
              )}
              {(video || image) && (
                <Options<number>
                  label="分辨率"
                  value={atSource ? 0 : resolution}
                  change={(v) => {
                    if (image) setUseSource(v === 0)
                    if (v) setResolution(v)
                  }}
                  options={
                    image && native
                      ? [
                          [480, '480p'],
                          [720, '720p'],
                          [1080, '1080p'],
                          [0, '原尺寸'],
                        ]
                      : [
                          [480, '480p'],
                          [720, '720p'],
                          [1080, '1080p'],
                        ]
                  }
                />
              )}
              {video && (
                <Options<number>
                  label="帧率"
                  value={fps}
                  change={setFps}
                  options={[
                    [24, '24'],
                    [25, '25'],
                    [30, '30'],
                    [60, '60'],
                  ]}
                />
              )}
              {(video || (image && format === 'jpeg')) && (
                <Options<Quality>
                  label="画质"
                  value={quality}
                  change={setQuality}
                  options={[
                    ['normal', '标准'],
                    ['high', '高画质'],
                  ]}
                />
              )}
              {video && (
                <label className="ex-row">
                  <span>音频</span>
                  <span className="ex-check">
                    <input
                      type="checkbox"
                      checked={withAudio && !!audioCount}
                      disabled={!audioCount}
                      onChange={(e) => setWithAudio(e.target.checked)}
                    />
                    {audioCount ? '包含音频' : '无可用音轨'}
                  </span>
                </label>
              )}
              {audio && (
                <>
                  <div className="ex-row">
                    <span>采样率</span>
                    <strong>44.1 kHz</strong>
                  </div>
                  <div className="ex-row">
                    <span>声道</span>
                    <strong>立体声</strong>
                  </div>
                </>
              )}
              {kind === 'subtitle' && (
                <div className="ex-row">
                  <span>内容</span>
                  <strong>全部字幕轨道</strong>
                </div>
              )}
            </div>
          ) : (
            <div className="ex-status" role="status">
              {result ? (
                <>
                  <CheckCircle2 className="ex-complete" size={34} />
                  <h3>文件已生成</h3>
                  <p>
                    {filename} · {sizeLabel(result.size)}
                  </p>
                  <p>若浏览器没有自动下载，请点击「再次下载」。</p>
                </>
              ) : (
                status && (
                  <>
                    <h3>
                      {status.label}
                      <span>{status.percent !== undefined ? status.percent + '%' : ''}</span>
                    </h3>
                    <progress max="100" value={status.percent} aria-label={status.label} />
                    {!!status.frame && (
                      <p>
                        {status.frame} / {frames} 帧
                      </p>
                    )}
                    <p>请保持页面打开，等待导出完成。</p>
                  </>
                )
              )}
            </div>
          )}
        </div>
        {settings && (
          <div
            className={'ex-note' + (error || blocked ? ' ex-warn' : '')}
            role={error || blocked ? 'alert' : undefined}
          >
            {error || blocked ? <CircleAlert size={16} /> : <Info size={16} />}
            <span>{error || blocked || note}</span>
          </div>
        )}
        <div className="ex-actions">
          {settings ? (
            <>
              <button type="button" onClick={close}>
                取消
              </button>
              <button type="submit" className="ex-primary" disabled={!!blocked}>
                <Download size={16} />
                开始导出
              </button>
            </>
          ) : result ? (
            <>
              <button type="button" onClick={() => download(result, filename)}>
                <Download size={16} />
                再次下载
              </button>
              <button type="button" className="ex-primary" onClick={close}>
                完成
              </button>
            </>
          ) : (
            <button type="button" onClick={cancel}>
              取消导出
            </button>
          )}
        </div>
      </form>
    </dialog>
  )
}
