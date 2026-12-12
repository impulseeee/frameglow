import { useState, useEffect, useRef, useCallback, lazy, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Menu,
  ChevronDown,
  ChevronRight,
  Undo2,
  Redo2,
  Keyboard,
  CircleHelp,
  ArrowUp,
  CloudCheck,
  CloudAlert,
  FilePlus2,
  FolderOpen,
  Save,
  FileArchive,
  FolderInput,
  Film,
  SlidersHorizontal,
  X,
  Check,
  LoaderCircle,
} from 'lucide-react'
import './style.css'
import {
  type Asset,
  type Clip,
  type Project,
  active,
  importRatio,
  mainClips,
  mainEnd,
  blankProject,
  clamp,
  durationOf,
  uid,
  clip,
  freeTrack,
  replaceMain,
  sizeOf,
  valueAt,
} from './model'
import {
  type Cue,
  initial,
  loadFile,
  makeCaptions,
  restoreProject,
  saveProject,
  archive,
  readArchive,
} from './io'
import { syncSound, stopSound } from './sound'
import Player from './Player'
import Library, { tools } from './Library'
import Timeline from './Timeline'
import Inspector from './Inspector'
import { Dialog, Help, RecordDialog } from './Dialogs'
const RetouchDialog = lazy(() => import('./RetouchDialog'))
const ExportDialog = lazy(() => import('./ExportDialog'))
const CropDialog = lazy(() => import('./CropDialog'))
type Modal =
  | 'new'
  | 'demo'
  | 'export'
  | 'crop'
  | 'retouch'
  | 'keys'
  | 'help'
  | 'record'
  | 'rename'
  | 'captions'
  | 'open'
  | ''
type State = ReturnType<typeof initial>
const mediaAccept = 'video/*,audio/*,image/*,.mp4,.mov,.m4v,.mkv,.webm,.mp3,.wav,.m4a,.flac,.heic'
const defaultState = initial()

function isConfirmOrHelp(modal: Modal) {
  return modal && !['export', 'crop', 'retouch'].includes(modal)
}
function App({ start }: { start: State }) {
  const [project, setProject] = useState(start.project)
  const [id, select] = useState(start.selected)
  const [time, setTime] = useState(start.time)
  const [playing, setPlaying] = useState(false)
  const [master, setMaster] = useState(1)
  const [tab, setTab] = useState(0)
  const [drawer, setDrawer] = useState('')
  const [modal, setModal] = useState<Modal>('')
  const [menu, setMenu] = useState(false)
  const [toast, setToast] = useState('')
  const [busy, setBusy] = useState('')
  const [save, setSave] = useState('保存中')
  const [draft, setDraft] = useState('')
  const [pending, setPending] = useState<Clip[]>([])
  const [pendingProject, setPendingProject] = useState<Project>()
  const [over, setOver] = useState(false)
  const current = useRef<State>(start),
    history = useRef<State[]>([]),
    future = useRef<State[]>([])
  const timer = useRef(0),
    lastEdit = useRef({ at: 0, tag: '' })
  const mfile = useRef<HTMLInputElement>(null),
    pfile = useRef<HTMLInputElement>(null)
  const saving = useRef(Promise.resolve())
  const selected = project.clips.find((c) => c.id === id)
  const duration = durationOf(project)
  const { width, height } = sizeOf(project.ratio)
  current.current = { project, selected: id, time }
  const notify = useCallback((s: string) => {
    setToast(s)
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setToast(''), 2800)
  }, [])
  const pause = () => setPlaying(false)
  const close = () => setModal('')
  const show = (v: Modal) => {
    pause()
    setToast('')
    setMenu(false)
    setDrawer('')
    setModal(v)
  }
  const seek = (t: number) => {
    pause()
    setTime(clamp(t, 0, durationOf(current.current.project)))
  }
  const selectTab = (i: number) => {
    setTab(i)
    setDrawer(window.innerWidth <= 880 ? 'lib' : '')
    setMenu(false)
  }
  const inspect = () => setDrawer(window.innerWidth <= 880 ? 'edit' : '')
  const hideDrawer = () => setDrawer('')
  function toggle() {
    if (playing) return pause()
    if (!duration) return notify('请先添加素材')
    const t = time >= duration - 0.0001 ? 0 : time
    syncSound(project, t, true, master)
    setTime(t)
    setPlaying(true)
  }
  useEffect(() => {
    if (!playing) {
      syncSound(current.current.project, current.current.time, false, master)
      return
    }
    const startTime = performance.now() - current.current.time * 1000
    let frame = 0
    const tick = (now: number) => {
      const t = clamp((now - startTime) / 1000, 0, duration)
      setTime(t)
      syncSound(current.current.project, t, true, master)
      if (t < duration) frame = requestAnimationFrame(tick)
      else setPlaying(false)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing, master, duration])
  useEffect(() => {
    let disposed = false
    const save = () => {
      const data = current.current
      saving.current = saving.current
        .then(() => saveProject(data))
        .then(() => {
          if (!disposed) setSave('已保存')
        })
        .catch(() => {
          if (!disposed) setSave('未保存')
        })
    }
    const handle = setTimeout(save, 350)
    window.addEventListener('pagehide', save)
    return () => {
      clearTimeout(handle)
      disposed = true
      window.removeEventListener('pagehide', save)
    }
  }, [project])
  useEffect(() => () => stopSound(), [])
  function put(next: State) {
    pause()
    setSave('保存中')
    current.current = next
    setProject(next.project)
    select(next.selected)
    setTime(next.time)
  }
  function edit(patch: Partial<Project>, tag = '') {
    const old = current.current
    const now = performance.now()
    if (!tag || lastEdit.current.tag !== tag || now - lastEdit.current.at > 450) {
      history.current.push(old)
      if (history.current.length > 80) history.current.shift()
    }
    future.current = []
    lastEdit.current = { tag, at: now }
    const next = { ...old.project, pristineDemo: false, ...patch }
    put({ project: next, selected: old.selected, time: Math.min(old.time, durationOf(next)) })
  }
  function undo(redo = false) {
    const source = redo ? future : history,
      dest = redo ? history : future
    const next = source.current.pop()
    if (!next) return notify(redo ? '没有可重做的操作' : '没有可撤销的操作')
    dest.current.push(current.current)
    lastEdit.current.tag = ''
    put(next)
  }
  function move(cid: string, patch: Partial<Clip>, ratio?: string) {
    const p = current.current.project,
      c = p.clips.find((x) => x.id === cid)
    if (!c) return
    if (p.tracks[c.track]?.locked) return notify('请先解锁轨道')
    const changed = { ...c, ...patch }
    let clips = p.clips.map((x) => (x === c ? changed : x))
    if (c.track === 'video' && c.duration !== changed.duration)
      clips = replaceMain(clips, mainClips({ ...p, clips }))
    edit({ clips, ...(ratio ? { ratio } : {}) }, cid + Object.keys(patch).join())
  }
  function update(patch: Partial<Clip>) {
    if (selected) move(selected.id, patch)
  }
  function changeProject(v: Project) {
    edit({ ...v, pristineDemo: v === defaultState.project })
    setTime(v === defaultState.project ? 3 : 0)
    select(v.clips[0]?.id || '')
    setTab(0)
    close()
    hideDrawer()
    stopSound()
  }
  function replace(v: 'demo' | 'new' | 'open') {
    if (v === 'new') setDraft('未命名项目')
    show(v)
  }
  function split() {
    const c = selected && active(selected, time) ? selected : mainClips(project).find((x) => active(x, time))
    if (!c) return notify('请将播放头移到片段内')
    if (project.tracks[c.track]?.locked) return notify('轨道已锁定')
    const cut = time - c.start
    if (cut < 0.08 || c.duration - cut < 0.08) return notify('请在距离片段两端至少 0.08 秒处切割')
    const left = { ...c, duration: cut, transition: 'none', fadeOut: 0, keys: { ...c.keys } }
    const right = {
      ...c,
      id: uid(),
      start: time,
      duration: c.duration - cut,
      offset: c.offset + cut * c.speed,
      fadeIn: 0,
      keys: { ...c.keys },
    }
    for (const k of Object.keys(c.keys) as (keyof Clip['keys'])[]) {
      const keys = c.keys[k]!,
        value = valueAt(c, k, cut)
      left.keys[k] = [...keys.filter((x) => x.time < cut), { time: cut, value }]
      right.keys[k] = [
        { time: 0, value },
        ...keys.filter((x) => x.time > cut).map((x) => ({ ...x, time: x.time - cut })),
      ]
    }
    edit({ clips: project.clips.flatMap((x) => (x === c ? [left, right] : [x])) })
    select(right.id)
  }
  function remove() {
    if (!selected || project.tracks[selected.track]?.locked) return notify('请先选择未锁定的片段')
    const rest = project.clips.filter((c) => c !== selected)
    const clips =
      selected.track === 'video' ? replaceMain(rest, mainClips({ ...project, clips: rest })) : rest
    edit({ clips })
    select(clips.find((c) => c.track === 'video' && active(c, time))?.id || clips[0]?.id || '')
  }
  function duplicate() {
    if (!selected || project.tracks[selected.track]?.locked) return
    const c = { ...selected, id: uid(), start: selected.start + selected.duration }
    let clips = [...project.clips, c]
    if (c.track === 'video') {
      const main = mainClips(project)
      main.splice(main.indexOf(selected) + 1, 0, c)
      clips = replaceMain(clips, main)
    } else if (
      project.clips.some(
        (x) => x.track === c.track && x.start < c.start + c.duration && x.start + x.duration > c.start,
      )
    ) {
      if (c.kind === 'subtitle')
        c.start = Math.max(
          ...project.clips.filter((x) => x.track === c.track).map((x) => x.start + x.duration),
        )
      else c.track = freeTrack(project, c.track.replace(/\d+$/, ''), c.start, c.duration)
    }
    edit({ clips })
    select(c.id)
    setTime(c.start)
  }
  function addAsset(a: Asset, pip = false, base = current.current.project, focus = true, existing = true) {
    const audio = a.kind === 'audio',
      main = !audio && !pip
    if (main && base.tracks.video?.locked) {
      notify('请先解锁视频轨道')
      return base
    }
    const original = a.id.endsWith('-sound')
      ? base.clips.find((c) => c.id === current.current.selected && c.assetId + '-sound' === a.id)
      : undefined
    const start = main ? mainEnd(base) : (original?.start ?? (existing ? current.current.time : 0))
    const duration = original?.duration ?? a.duration
    const track = main ? 'video' : freeTrack(base, audio ? 'audio' : 'overlay', start, duration)
    const item = clip({
      kind: a.kind,
      assetId: a.id,
      track,
      start,
      duration,
      scale: pip ? 42 : 100,
      ...(original
        ? {
            speed: original.speed,
            offset: original.offset,
            volume: original.volume,
            fadeIn: original.fadeIn,
            fadeOut: original.fadeOut,
          }
        : {}),
    })
    const clips = [...base.clips.map((c) => (original === c ? { ...c, volume: 0 } : c)), item]
    const assets = base.assets.some((x) => x.id === a.id) ? base.assets : [...base.assets, a]
    const updated = { ...base, pristineDemo: false, assets, clips }
    if (focus) {
      edit(updated)
      select(item.id)
      setTime(start)
      hideDrawer()
      if (original) notify('已分离原声，原视频片段已静音')
    }
    return updated
  }
  function addText(c: Clip) {
    let start = time >= duration && duration > 0 ? Math.max(0, duration - c.duration) : time
    if (c.kind === 'subtitle') {
      if (project.tracks.subtitle?.locked) return notify('请先解锁字幕轨道')
      const others = project.clips.filter((i) => i.kind === 'subtitle').sort((a, b) => a.start - b.start)
      for (const x of others) if (active(x, start)) start = x.start + x.duration
      const next = others.find((x) => x.start > start)
      if (next) c.duration = Math.min(c.duration, next.start - start)
    }
    c.start = start
    c.track = c.kind === 'subtitle' ? 'subtitle' : freeTrack(project, 'text', start, c.duration)
    edit({ clips: [...project.clips, c] })
    select(c.id)
    setTime(start)
    inspect()
  }
  function applyCaptions(captions: Clip[]) {
    const p = current.current.project
    if (p.tracks.subtitle?.locked) return notify('请先解锁字幕轨道')
    const track = { locked: false, hidden: false }
    edit({
      clips: [...p.clips.filter((c) => c.kind !== 'subtitle'), ...captions],
      tracks: { ...p.tracks, subtitle: track },
    })
    setTime(captions[0].start)
    select(captions[0].id)
    notify('已添加 ' + captions.length + ' 条字幕')
    close()
  }
  function subtitles(cues: Cue[]) {
    const c = makeCaptions(cues, height)
    if (current.current.project.clips.some((c) => c.kind === 'subtitle')) {
      setPending(c)
      show('captions')
    } else applyCaptions(c)
  }
  function applyStyle() {
    if (!selected || project.tracks.subtitle?.locked) return
    const {
      font,
      size,
      bold,
      italic,
      color,
      stroke,
      outline,
      shadow,
      background,
      align,
      spacing,
      x,
      y,
      rotation,
      scale,
      opacity,
    } = selected
    edit({
      clips: project.clips.map((c) =>
        c.kind === 'subtitle'
          ? {
              ...c,
              font,
              size,
              bold,
              italic,
              color,
              stroke,
              outline,
              shadow,
              background,
              align,
              spacing,
              x,
              y,
              rotation,
              scale,
              opacity,
            }
          : c,
      ),
    })
    notify('已统一字幕样式')
  }
  function openFiles(audio = false) {
    pause()
    setMenu(false)
    const input = mfile.current!
    input.accept = audio ? 'audio/*,.wav,.mp3,.flac,.m4a' : mediaAccept
    input.click()
  }
  async function importFiles(files: File[]) {
    if (!files.length) return
    pause()
    close()
    hideDrawer()
    setBusy('正在读取素材')
    const loaded: Asset[] = []
    let failure = ''
    for (const file of files) {
      try {
        loaded.push(await loadFile(file))
      } catch (e) {
        failure = file.name + ' 导入失败，请检查格式或编码'
      }
    }
    if (loaded.length) {
      let p = current.current.project
      const first = loaded.find((a) => a.kind !== 'audio')
      const startFresh = p.pristineDemo && !!first
      if (startFresh) p = { ...blankProject(), name: first!.name.replace(/\.[^.]+$/, '') || '未命名项目' }
      const existing = !!p.clips.length
      if (!existing && first) {
        p = { ...p, ratio: importRatio(first.width, first.height) }
      }
      p = { ...p, assets: [...p.assets, ...loaded] }
      const before = p.clips.length
      for (const a of loaded) p = addAsset(a, false, p, false, existing)
      edit(p)
      if (p.clips[before]) {
        select(p.clips[before].id)
        setTime(p.clips[before].start)
      }
      setTab(loaded.every((a) => a.kind === 'audio') ? 1 : 0)
      if (startFresh && !failure) notify('已用导入素材新建项目，撤销可返回示例')
      else if (!failure)
        notify('已导入 ' + loaded.length + ' 个素材' + (p.clips.length > before ? '并加入时间线' : ''))
    }
    if (failure) notify(failure)
    setBusy('')
  }
  async function saveFile() {
    setMenu(false)
    pause()
    setBusy('正在打包工程文件')
    try {
      await archive(project)
      notify('工程文件已生成')
    } catch {
      notify('无法打包工程，请检查浏览器可用内存')
    }
    setBusy('')
  }
  async function openProject(file?: File) {
    if (!file) return
    setBusy('正在读取工程文件')
    try {
      setPendingProject(await readArchive(file))
      replace('open')
    } catch {
      notify('无法读取工程文件，请选择有效的 .frame 文件')
    }
    setBusy('')
  }
  const crop = () => {
    if (selected && (selected.kind === 'image' || selected.kind === 'video')) show('crop')
  }
  const step = (n: number) => seek(time + n / 30)
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (modal || busy) {
        if (e.key === 'Escape' && isConfirmOrHelp(modal)) close()
        return
      }
      if (e.key === 'Escape') {
        setMenu(false)
        hideDrawer()
        return
      }
      if (e.target instanceof HTMLElement && e.target.closest('input,textarea,select,[contenteditable]'))
        return
      const ctrl = e.ctrlKey || e.metaKey
      const actions: Record<string, () => void> = ctrl
        ? {
            z: () => undo(e.shiftKey),
            y: () => undo(true),
            s: saveFile,
            i: () => openFiles(),
            e: () => show('export'),
            d: duplicate,
            b: split,
          }
        : {
            ' ': toggle,
            s: split,
            delete: remove,
            backspace: remove,
            arrowleft: () => step(-1),
            arrowright: () => step(1),
            home: () => seek(0),
            end: () => seek(duration),
          }
      const fn = actions[e.key.toLowerCase()]
      if (fn) {
        e.preventDefault()
        fn()
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  const props = { project, selected, time, duration, select, edit, update, seek, notify, width, height }
  function rename() {
    setDraft(project.name)
    show('rename')
  }
  const isConfirm = ['new', 'demo', 'open', 'rename', 'captions'].includes(modal)
  const confirm = () => {
    if (modal === 'new') changeProject({ ...blankProject(), name: draft.trim() || '未命名项目' })
    if (modal === 'demo') changeProject(defaultState.project)
    if (modal === 'rename') {
      edit({ name: draft.trim() || project.name })
      close()
    }
    if (modal === 'open' && pendingProject) changeProject(pendingProject)
    if (modal === 'captions') applyCaptions(pending)
  }
  const asset = project.assets.find((a) => a.id === selected?.assetId)
  return (
    <main
      className="editor"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          setOver(true)
        }
      }}
      onDragLeave={(e) => {
        if (!e.relatedTarget) setOver(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        setOver(false)
        if (!busy && !modal) void importFiles([...e.dataTransfer.files])
      }}
    >
      <input
        type="file"
        hidden
        multiple
        ref={mfile}
        onChange={(e) => {
          void importFiles([...(e.target.files || [])])
          e.target.value = ''
        }}
      />
      <input
        type="file"
        hidden
        ref={pfile}
        accept=".frame"
        onChange={(e) => {
          void openProject(e.target.files?.[0])
          e.target.value = ''
        }}
      />
      <header>
        <div className="brand">
          <img src="/mark.svg" alt="" />
          帧光
        </div>
        <i className="sep" />
        <button className="menu-trigger" aria-label="菜单" onClick={() => setMenu(!menu)}>
          <Menu />
          <span>菜单</span>
          <ChevronDown size={16} />
        </button>
        <i className="sep desktop" />
        <div className="undo-buttons">
          <button title="撤销 (Ctrl+Z)" onClick={() => undo()}>
            <Undo2 />
          </button>
          <button title="重做 (Ctrl+Shift+Z)" onClick={() => undo(true)}>
            <Redo2 />
          </button>
        </div>
        <div className="project-name">
          <button onClick={rename} title="修改项目名称">
            <span>{project.name}</span>
            <ChevronDown />
          </button>
          <span className="saved" title="自动保存到当前浏览器">
            {save === '未保存' ? <CloudAlert /> : <CloudCheck />}
            {save}
          </span>
        </div>
        <div className="top-right">
          <button title="键盘快捷键" className="desktop" onClick={() => show('keys')}>
            <Keyboard />
          </button>
          <button title="使用指南" className="desktop" onClick={() => show('help')}>
            <CircleHelp />
          </button>
          <button className="primary export-btn" onClick={() => show('export')}>
            <ArrowUp />
            导出
          </button>
        </div>
        {menu && (
          <>
            <div className="menu-cover" onClick={() => setMenu(false)} />
            <div className="menu-list">
              <button onClick={() => replace('new')}>
                <FilePlus2 />
                新建项目
              </button>
              <button
                onClick={() => {
                  setMenu(false)
                  pfile.current?.click()
                }}
              >
                <FolderOpen />
                打开工程文件
              </button>
              <button onClick={saveFile}>
                <Save />
                保存工程文件<small>Ctrl S</small>
              </button>
              <hr />
              <button onClick={() => openFiles()}>
                <FolderInput />
                导入素材<small>Ctrl I</small>
              </button>
              <button onClick={() => replace('demo')}>
                <Film />
                打开示例工程
              </button>
              <button onClick={() => show('help')}>
                <CircleHelp />
                使用指南
              </button>
              <a
                className="source-download"
                href="/frameglow.zip"
                download="FrameGlow.zip"
                onClick={() => setMenu(false)}
              >
                <FileArchive />
                下载应用源码
              </a>
            </div>
          </>
        )}
      </header>
      <nav>
        {tools.map(([label, Icon], i) => (
          <button key={label} className={tab === i ? 'on' : ''} onClick={() => selectTab(i)}>
            <Icon />
            {label}
          </button>
        ))}
      </nav>
      {drawer && <div className="mobile scrim" onClick={hideDrawer} />}
      <div className={'bin panel ' + (drawer === 'lib' ? 'shown' : '')}>
        <div className="mobile drawer-top">
          {tools[tab][0]}
          <button onClick={hideDrawer}>
            <X />
          </button>
        </div>
        <Library
          {...props}
          tab={tab}
          openFiles={openFiles}
          add={addAsset}
          addText={addText}
          subtitles={subtitles}
          record={() => show('record')}
          pause={pause}
          inspect={inspect}
          close={hideDrawer}
        />
      </div>
      <Player
        {...props}
        playing={playing}
        toggle={toggle}
        master={master}
        mute={() => setMaster(master ? 0 : 1)}
        step={step}
        open={() => openFiles()}
        inspect={inspect}
        move={move}
      />
      <div className={'properties panel ' + (drawer === 'edit' ? 'shown' : '')}>
        <div className="mobile drawer-top">
          片段属性
          <button onClick={hideDrawer}>
            <Check />
          </button>
        </div>
        <Inspector {...props} crop={crop} applyStyle={applyStyle} retouch={() => show('retouch')} />
      </div>
      <Timeline
        {...props}
        split={split}
        remove={remove}
        duplicate={duplicate}
        crop={crop}
        record={() => show('record')}
        transition={(id) => {
          select(id)
          selectTab(6)
        }}
        addAsset={(id) => {
          const a = project.assets.find((a) => a.id === id)
          if (a) addAsset(a)
        }}
      />
      <button className="mobile quick-inspect" onClick={inspect}>
        <SlidersHorizontal />
        {!selected
          ? '项目信息'
          : {
              audio: '编辑音频',
              text: '编辑文本',
              subtitle: '编辑字幕',
              video: '编辑画面',
              image: '编辑图片',
              sticker: '编辑贴纸',
            }[selected.kind]}
        <ChevronRight />
      </button>
      <Suspense
        fallback={
          <div className="backdrop">
            <LoaderCircle className="spin" />
          </div>
        }
      >
        {modal === 'export' && <ExportDialog project={project} time={time} close={close} />}
        {modal === 'retouch' && asset && selected && (
          <RetouchDialog
            asset={asset}
            close={close}
            apply={async (file) => {
              setBusy('正在保存修图副本')
              close()
              try {
                const a = await loadFile(file)
                edit({
                  assets: [...project.assets, a],
                  clips: project.clips.map((c) => (c === selected ? { ...c, assetId: a.id } : c)),
                })
                notify('修图副本已应用，原图保留在素材库')
              } catch {
                notify('无法保存图片，请降低图片尺寸')
              } finally {
                setBusy('')
              }
            }}
          />
        )}
        {modal === 'crop' && selected && asset && (
          <CropDialog
            asset={asset}
            clip={selected}
            time={time}
            apply={(crop, ratio) => {
              move(selected.id, { crop }, ratio)
              close()
            }}
            close={close}
          />
        )}
      </Suspense>
      {(modal === 'help' || modal === 'keys') && <Help keys={modal === 'keys'} close={close} />}
      {modal === 'record' && (
        <RecordDialog
          done={(f) => {
            close()
            void importFiles([f])
          }}
          close={close}
        />
      )}
      {isConfirm && (
        <Dialog
          title={
            (
              {
                new: '新建项目',
                rename: '修改项目名称',
                demo: '打开示例工程',
                open: '打开工程文件',
                captions: '替换现有字幕',
              } as Record<string, string>
            )[modal]
          }
          close={close}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault()
              confirm()
            }}
          >
            {(modal === 'new' || modal === 'rename') && (
              <input
                autoFocus
                className="project-input"
                aria-label="项目名称"
                maxLength={60}
                onFocus={(e) => e.target.select()}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
              />
            )}
            {modal === 'captions' ? (
              <p>用刚生成的 {pending.length} 条字幕替换当前字幕轨道？此操作可以撤销。</p>
            ) : (
              modal !== 'rename' && <p>当前自动草稿将被替换。若要保留，请先从菜单保存工程文件。</p>
            )}
            <div className="dialog-actions">
              <button type="button" onClick={close}>
                取消
              </button>
              <button className="primary" type="submit">
                {modal === 'new' ? '创建项目' : modal === 'captions' ? '替换字幕' : '确定'}
              </button>
            </div>
          </form>
        </Dialog>
      )}
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
      {over && <div className="drag-cover">松开以导入素材</div>}
      {busy && (
        <div className="backdrop busy">
          <LoaderCircle className="spin" />
          {busy}
        </div>
      )}
    </main>
  )
}
void restoreProject()
  .catch(() => undefined)
  .then((state) => createRoot(document.getElementById('root')!).render(<App start={state || defaultState} />))
