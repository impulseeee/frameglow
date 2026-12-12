import { useEffect, useRef, useState } from 'react'
import {
  Folder,
  Music4,
  Type,
  Captions,
  Smile,
  Star,
  Blend,
  Search,
  LayoutGrid,
  List,
  Plus,
  ChevronDown,
  ChevronRight,
  Video,
  Image as Photo,
  Trash2,
  PictureInPicture2,
  Music,
  Play,
  Pause,
  Mic,
  Upload,
  Download,
  FolderOpen,
  AudioLines,
  X,
  FileText,
  LoaderCircle,
  WandSparkles,
  CirclePlus,
} from 'lucide-react'
import {
  type Asset,
  type Clip,
  type EditorProps,
  mainClips,
  active,
  clip,
  filters,
  effects,
  transitions,
  soundtrack,
  timeString,
  textClip,
} from './model'
import { download, srt, readSubtitles, type Cue } from './io'
import { mixSound } from './sound'
function Cut() {
  return (
    <svg fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.6} strokeLinejoin="round">
      <path d="M2 6 Q2 4 4 5 L20 19 Q22 20 22 18 L22 6 Q22 4 20 5 L4 19 Q2 20 2 18 Z" />
    </svg>
  )
}
function Colors() {
  return (
    <svg fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
      <circle cx="12" cy="7.7" r="5.7" />
      <circle cx="7.4" cy="15.8" r="5.7" />
      <circle cx="16.6" cy="15.8" r="5.7" />
    </svg>
  )
}
export const tools = [
  ['媒体', Folder],
  ['音频', Music4],
  ['文本', Type],
  ['字幕', Captions],
  ['贴纸', Smile],
  ['特效', Star],
  ['转场', Cut],
  ['滤镜', Colors],
] as const
type Props = EditorProps & {
  tab: number
  openFiles: (audio?: boolean) => void
  add: (a: Asset, pip?: boolean) => void
  addText: (c: Clip) => void
  subtitles: (cues: Cue[]) => void
  record: () => void
  pause: () => void
  inspect: () => void
  close: () => void
}
export default function Library(p: Props) {
  return (
    <div className="library">
      {p.tab === 0 ? (
        <Media {...p} />
      ) : p.tab === 1 ? (
        <AudioPanel {...p} />
      ) : p.tab === 2 ? (
        <Texts {...p} />
      ) : p.tab === 3 ? (
        <Subtitles {...p} />
      ) : p.tab === 4 ? (
        <Stickers {...p} />
      ) : (
        <Styles {...p} />
      )}
    </div>
  )
}
function Media({ project, edit, selected, notify, openFiles, add }: Props) {
  const [search, setSearch] = useState(false),
    [keyword, setKeyword] = useState(''),
    [list, setList] = useState(false),
    [open, setOpen] = useState(true)
  const items = project.assets.filter(
    (a) =>
      (a.kind !== 'audio' || !a.src.startsWith('/demo/')) &&
      a.name.toLowerCase().includes(keyword.toLowerCase()),
  )
  const discard = (a: Asset) => {
    if (project.clips.some((c) => c.assetId === a.id))
      return notify('该素材已在时间线上使用，请先删除对应片段')
    edit({ assets: project.assets.filter((x) => x.id !== a.id) })
  }
  return (
    <>
      <div className="lib-head">
        {search ? (
          <input
            className="searchbox"
            aria-label="搜索素材"
            autoFocus
            value={keyword}
            placeholder="搜索素材"
            onChange={(e) => setKeyword(e.target.value)}
          />
        ) : (
          <button className="raised import" onClick={() => openFiles()}>
            <Plus />
            导入素材
          </button>
        )}
        <button
          className="raised square"
          onClick={() => {
            setSearch(!search)
            setKeyword('')
          }}
          title={search ? '关闭搜索' : '搜索素材'}
        >
          {search ? <X /> : <Search />}
        </button>
        <button
          className="raised square"
          onClick={() => setList(!list)}
          title={list ? '网格视图' : '列表视图'}
        >
          {list ? <List /> : <LayoutGrid />}
        </button>
      </div>
      <button className="folder-title" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? <ChevronDown /> : <ChevronRight />}本地素材 <span>({items.length})</span>
      </button>
      {open && (
        <div className={'media-list' + (list ? ' compact' : '')}>
          {items.map((a) => (
            <div className="asset" key={a.id}>
              <button
                title={a.name + ' · 添加到时间线'}
                aria-label={'添加 ' + a.name}
                className={'asset-main' + (a.id === selected?.assetId ? ' chosen' : '')}
                onClick={() => add(a)}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData('assetId', a.id)
                  e.dataTransfer.effectAllowed = 'copy'
                }}
              >
                <div className="asset-thumb">
                  {a.thumb ? <img src={a.thumb} draggable={false} alt="" /> : <Music />}
                  <span className="badge filekind">
                    {a.kind === 'image' ? <Photo /> : a.kind === 'audio' ? <Music /> : <Video />}
                  </span>
                  <span className="badge filetime">{timeString(a.duration, false)}</span>
                  <span className="asset-plus">
                    <CirclePlus />
                  </span>
                </div>
                <span className="asset-name">{a.name}</span>
              </button>
              <div className="asset-options">
                {a.kind !== 'audio' && (
                  <button title="添加画中画" onClick={() => add(a, true)}>
                    <PictureInPicture2 />
                  </button>
                )}
                <button title="移除素材" onClick={() => discard(a)}>
                  <Trash2 />
                </button>
              </div>
            </div>
          ))}
          {!items.length &&
            (keyword ? (
              <p className="hint">没有找到相关素材</p>
            ) : (
              <button className="empty drop" onClick={() => openFiles()}>
                <FolderOpen />
                点击或拖入视频、图片、音频<small>MP4、WebM、JPG、PNG、MP3 等</small>
              </button>
            ))}
        </div>
      )}
    </>
  )
}
function AudioPanel(p: Props) {
  const player = useRef<HTMLAudioElement | null>(null)
  const [current, setCurrent] = useState('')
  useEffect(
    () => () => {
      player.current?.pause()
    },
    [],
  )
  const preview = (a: Asset) => {
    player.current?.pause()
    p.pause()
    if (current === a.id) {
      setCurrent('')
      return
    }
    const audio = new Audio(a.src)
    audio.onended = () => setCurrent('')
    player.current = audio
    setCurrent(a.id)
    audio.play().catch(() => {
      setCurrent('')
      p.notify('无法播放该配乐')
    })
  }
  const user = p.project.assets.filter((a) => a.kind === 'audio' && !a.src.startsWith('/demo/'))
  const video = p.project.assets.find((a) => a.id === p.selected?.assetId && a.kind === 'video' && !a.silent)
  return (
    <>
      <div className="lib-head">
        <button className="raised import" onClick={() => p.openFiles(true)}>
          <Plus />
          导入音频
        </button>
        <button className="raised" onClick={p.record}>
          <Mic />
          录音
        </button>
      </div>
      {video && (
        <button
          className="wide"
          onClick={() => {
            const c = p.selected!
            if (p.project.tracks[c.track]?.locked) return p.notify('请先解锁轨道')
            p.add({ ...video, id: video.id + '-sound', kind: 'audio', name: video.name + ' 原声', thumb: '' })
          }}
        >
          提取所选视频原声
        </button>
      )}
      {[
        ['本地音频', user],
        ['免费配乐', soundtrack],
      ].map(
        ([title, items]) =>
          !!items.length && (
            <div key={String(title)}>
              <h3>{String(title)}</h3>
              {(items as Asset[]).map((a, i) => (
                <div className="song" key={a.id}>
                  <button
                    className="song-art"
                    style={
                      a.thumb ? { backgroundImage: 'linear-gradient(#0004,#0004),url(' + a.thumb + ')' } : {}
                    }
                    onClick={() => preview(a)}
                    title={current === a.id ? '暂停试听' : '试听'}
                  >
                    {current === a.id ? <Pause fill="white" /> : <Play fill="white" />}
                  </button>
                  <span>
                    {a.name.replace(/\.mp3$/, '')}
                    <small>
                      {a.src.startsWith('/demo/') ? ['轻快夏日', '慵懒夜晚', '活力公路'][i] + ' · ' : ''}
                      {timeString(a.duration, false)}
                    </small>
                  </span>
                  <button
                    className="square raised"
                    title="添加配乐"
                    onClick={() => {
                      player.current?.pause()
                      setCurrent('')
                      p.add(a)
                    }}
                  >
                    <Plus />
                  </button>
                </div>
              ))}
            </div>
          ),
      )}
    </>
  )
}
function Texts(p: Props) {
  const styles: Partial<Clip>[] = [
    { text: 'Summer', font: 'Seaside', size: 270, flourish: true, rotation: -5, shadow: true },
    { text: '海风来信', font: 'serif', spacing: 32, flourish: true, size: 72, shadow: true },
    { text: '快乐出发', color: '#ffdf54', outline: 9, bold: true, italic: true, size: 110 },
    { text: '今日记录', background: '#fff2d0', color: '#412121', bold: true },
    { text: 'VLOG', size: 148, spacing: 38, bold: true, shadow: true },
    { text: '海边日记', color: '#fbb5d9', outline: 7, stroke: '#5e3b73', size: 96, bold: true },
    { text: 'CHAPTER 01', font: 'monospace', color: '#45f1c8', background: '#0e3530' },
    { text: '小小的幸福', color: '#ffffff', font: 'serif', outline: 7, stroke: '#ff7449' },
  ]
  return (
    <>
      <button
        className="wide primary"
        onClick={() => p.addText(clip({ kind: 'text', bold: true, shadow: true }))}
      >
        <Plus />
        添加文本
      </button>
      <h3>标题样式</h3>
      <div className="preset-grid">
        {styles.map((c) => (
          <button
            className="title-preset"
            style={{
              fontFamily: c.font,
              color: c.color,
              fontWeight: c.bold ? 700 : 400,
              fontSize: c.font === 'Seaside' ? 34 : c.font === 'monospace' ? 14 : 20,
              letterSpacing: c.spacing ? 3 : 0,
              fontStyle: c.italic ? 'italic' : 'normal',
              WebkitTextStroke: c.outline ? '0.7px ' + c.stroke : undefined,
            }}
            key={c.text}
            onClick={() => p.addText(clip({ ...c, kind: 'text' }))}
          >
            <span style={{ background: c.background }}>{c.text}</span>
          </button>
        ))}
      </div>
      <p className="hint">点击添加到播放头位置，可在预览中拖动文字。</p>
    </>
  )
}
function Stickers(p: Props) {
  return (
    <>
      {Object.entries({
        旅行手账: '🏝️ 🌤️ 🌊 ⛱️ 🐚 🐠 🐬 🛟 ✈️ 🗺️ 🧳 📍 ⛵ 🚌 📷 🎞️',
        心情符号: '✨ ❤️ 💗 ⭐️ 💥 💬 ☁️ 🌈 😍 🤩 🥳 🌸 🔥 🍋 🥂 ☕',
        标注: '↗ → ↘ ↓ ↖ ← ↙ ↑ ✓ ✕ ★ ♡',
      }).map(([title, list]) => (
        <div key={title}>
          <h3>{title}</h3>
          <div className="stickers">
            {list.split(' ').map((text) => (
              <button
                key={text}
                onClick={() =>
                  p.addText(
                    clip({
                      kind: 'sticker',
                      text,
                      size: 225,
                      shadow: true,
                      color: title === '标注' ? '#fff067' : '#ffffff',
                    }),
                  )
                }
              >
                {text}
              </button>
            ))}
          </div>
        </div>
      ))}
    </>
  )
}
function Styles(p: Props) {
  const type = p.tab === 7 ? 'filter' : p.tab === 6 ? 'transition' : 'effect'
  const options =
    type === 'filter'
      ? Object.fromEntries(Object.entries(filters).map(([a, b]) => [a, b[0]]))
      : type === 'transition'
        ? transitions
        : effects
  const mains = mainClips(p.project),
    c = p.selected
  const target =
    type === 'transition'
      ? (mains.find((x) => x.id === c?.id) ?? mains.find((x) => active(x, p.time)))
      : c && !textClip(c) && c.kind !== 'audio'
        ? c
        : mains.find((x) => active(x, p.time))
  const last = target === mains.at(-1)
  const apply = (name: string) => {
    if (!target) return p.notify('请先选择一个视频或图片片段')
    if (type === 'transition' && last) return p.notify('请选择两个片段之间的转场按钮')
    if (p.project.tracks[target.track]?.locked) return p.notify('请先解锁该轨道')
    p.edit({ clips: p.project.clips.map((x) => (x.id === target.id ? { ...x, [type]: name } : x)) })
    p.select(target.id)
    if (type === 'transition') p.seek(target.start + target.duration - Math.min(0.25, target.duration / 4))
    else if (!active(target, p.time)) p.seek(target.start)
  }
  return (
    <>
      <h3>{tools[p.tab][0]}</h3>
      <div className="preset-grid">
        {Object.entries(options).map(([id, title]) => (
          <button
            className={'visual-preset ' + (target?.[type] === id ? 'current' : '')}
            key={id}
            onClick={() => apply(id)}
          >
            <div className={'sample ' + id} style={{ filter: filters[id]?.[1] }}>
              <img src="/demo/sea.jpg" alt="" />
              {type === 'transition' && id !== 'none' && (
                <img className="second" src="/demo/sunset.jpg" alt="" />
              )}
            </div>
            {title}
          </button>
        ))}
      </div>
      <p className="hint">
        {type === 'transition'
          ? '转场应用在所选主轨片段的结尾。'
          : '选择时间线中的视频或图片，点击样式即可应用。'}
      </p>
    </>
  )
}
function Subtitles(p: Props) {
  const [language, setLanguage] = useState('zh')
  const [range, setRange] = useState('all')
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const ctrl = useRef<AbortController | null>(null)
  const file = useRef<HTMLInputElement>(null)
  const captions = p.project.clips.filter((c) => c.kind === 'subtitle').sort((a, b) => a.start - b.start)
  useEffect(() => () => ctrl.current?.abort(), [])
  const recognize = async () => {
    p.pause()
    setError('')
    const c = range === 'clip' ? p.selected : undefined
    if (range === 'clip' && c?.kind !== 'audio' && c?.kind !== 'video')
      return setError('请在时间线上选择有声音的视频或音频片段。')
    const abort = new AbortController()
    ctrl.current = abort
    try {
      setStatus('正在提取音频')
      const offset = c?.start ?? 0
      const wav = await mixSound(
        c ? { ...p.project, clips: [c] } : p.project,
        offset,
        c?.duration ?? p.duration,
        'recognize',
        abort.signal,
      )
      if (!wav) throw Error('没有检测到声音，请添加带人声的素材，并确认音轨未静音。')
      setStatus('正在识别人声')
      const resp = await fetch('/api/recognize?language=' + language, {
        method: 'POST',
        body: wav,
        signal: abort.signal,
      })
      const data = await resp.json()
      if (!resp.ok) throw Error(data.error || '暂时无法识别，请稍后重试')
      if (!data.length) throw Error('未识别到人声，试试选择有对白的片段或切换语言。')
      p.subtitles(data.map((item: Cue) => ({ ...item, start: item.start + offset, end: item.end + offset })))
    } catch (e) {
      if (!abort.signal.aborted) setError((e as Error).message)
    } finally {
      ctrl.current = null
      setStatus('')
    }
  }
  return (
    <>
      <h3>
        <AudioLines />
        智能字幕
      </h3>
      <div className="line">
        <label htmlFor="language">识别语言</label>
        <select id="language" value={language} onChange={(e) => setLanguage(e.target.value)}>
          <option value="zh">中文</option>
          <option value="en">英语</option>
          <option value="auto">自动检测</option>
        </select>
      </div>
      <div className="line">
        <label htmlFor="scope">声音来源</label>
        <select id="scope" value={range} onChange={(e) => setRange(e.target.value)}>
          <option value="all">全部声音</option>
          <option value="clip">所选片段</option>
        </select>
      </div>
      {status ? (
        <button className="wide" onClick={() => ctrl.current?.abort()}>
          <LoaderCircle className="spin" />
          {status} · 取消
        </button>
      ) : (
        <button className="wide primary" onClick={recognize}>
          <WandSparkles />
          免费识别字幕
        </button>
      )}
      <p className="hint">
        识别音频会发送到应用服务器，较大或本机无法解码的文件会整段上传。
        {captions.length ? '导入或识别后可选择替换现有字幕。' : '识别后可逐句校对、调整时间。'}
      </p>
      {error && <p className="error">{error}</p>}
      <div className="split-buttons">
        <button
          onClick={() =>
            p.addText(
              clip({
                kind: 'subtitle',
                text: '输入字幕',
                size: 53,
                y: Math.round(p.height * 0.36),
                duration: 2,
                bold: true,
                outline: 5,
                shadow: true,
              }),
            )
          }
        >
          <Plus />
          手动添加
        </button>
        <button onClick={() => file.current?.click()}>
          <Upload />
          导入字幕
        </button>
      </div>
      <input
        type="file"
        accept=".srt,.vtt"
        hidden
        ref={file}
        onChange={async (e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f)
            try {
              p.subtitles(readSubtitles(await f.text()))
              setError('')
            } catch (ex) {
              setError((ex as Error).message)
            }
        }}
      />
      {!!captions.length && (
        <>
          <div className="sub-index">
            <h3>
              <FileText />
              字幕 ({captions.length})
            </h3>
            <button
              title="导出 SRT"
              onClick={() => download(new Blob(['\ufeff', srt(captions)]), p.project.name + '.srt')}
            >
              <Download />
              SRT
            </button>
          </div>
          {captions.map((c) => (
            <button
              key={c.id}
              className={'sub-item ' + (c.id === p.selected?.id ? 'current' : '')}
              onClick={() => {
                p.select(c.id)
                p.seek(c.start)
                p.inspect()
              }}
            >
              <small>
                {timeString(c.start, false)} – {timeString(c.start + c.duration, false)}
              </small>
              {c.text}
            </button>
          ))}
        </>
      )}
    </>
  )
}
