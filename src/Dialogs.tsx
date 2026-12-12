import { useRef, useEffect, useState, type ReactNode } from 'react'
import { X, Mic, Square } from 'lucide-react'
import { timeString } from './model'
export function Dialog({
  title,
  close,
  children,
}: {
  title: string
  close: () => void
  children: ReactNode
}) {
  return (
    <div
      className="backdrop"
      onMouseDown={(e) => {
        if (e.currentTarget === e.target) close()
      }}
    >
      <section role="dialog" aria-modal="true" aria-label={title} className="dialog">
        <div className="dialog-head">
          <h2>{title}</h2>
          <button title="关闭" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </section>
    </div>
  )
}
export function RecordDialog({ done, close }: { done: (f: File) => void; close: () => void }) {
  const recorder = useRef<MediaRecorder | null>(null)
  const [status, setStatus] = useState(''),
    [error, setError] = useState(''),
    [elapsed, setElapsed] = useState(0)
  const disposed = useRef(false)
  const timer = useRef(0)
  useEffect(
    () => () => {
      disposed.current = true
      clearInterval(timer.current)
      recorder.current?.stream.getTracks().forEach((t) => t.stop())
    },
    [],
  )
  async function begin() {
    setStatus('request')
    setError('')
    let media: MediaStream | undefined
    try {
      media = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (disposed.current) {
        media.getTracks().forEach((t) => t.stop())
        return
      }
      const r = new MediaRecorder(media)
      recorder.current = r
      const chunks: Blob[] = []
      r.ondataavailable = (e) => chunks.push(e.data)
      r.onstop = () => {
        clearInterval(timer.current)
        r.stream.getTracks().forEach((t) => t.stop())
        if (disposed.current) return
        const ext = r.mimeType.includes('mp4') ? 'm4a' : r.mimeType.includes('ogg') ? 'ogg' : 'webm'
        done(new File(chunks, '录音 ' + new Date().toLocaleTimeString() + '.' + ext, { type: r.mimeType }))
      }
      r.start()
      setStatus('record')
      const start = Date.now()
      timer.current = window.setInterval(() => setElapsed((Date.now() - start) / 1000), 100)
    } catch {
      media?.getTracks().forEach((t) => t.stop())
      setStatus('')
      setError('没有可用的麦克风。请检查设备及浏览器录音权限，或导入音频文件。')
    }
  }
  return (
    <Dialog title="录制旁白" close={close}>
      <div className="recorder">
        <div>{timeString(elapsed, false)}</div>
        <p>录音将从播放头位置加入音轨</p>
        {error && <p className="error">{error}</p>}
        <button
          className={'wide ' + (status === 'record' ? 'recording' : 'primary')}
          disabled={status === 'request'}
          onClick={status === 'record' ? () => recorder.current?.stop() : begin}
        >
          {status === 'record' ? (
            <>
              <Square fill="currentColor" />
              结束并添加
            </>
          ) : (
            <>
              <Mic />
              {status === 'request' ? '等待麦克风权限' : '开始录音'}
            </>
          )}
        </button>
      </div>
    </Dialog>
  )
}
export function Help({ keys, close }: { keys: boolean; close: () => void }) {
  return (
    <Dialog title={keys ? '键盘快捷键' : '帧光使用指南'} close={close}>
      {keys ? (
        <div className="keys">
          {Object.entries({
            '播放 / 暂停': '空格',
            逐帧移动: '←  →',
            分割片段: 'S',
            复制片段: 'Ctrl + D',
            删除片段: 'Delete',
            '撤销 / 重做': 'Ctrl + Z / Shift + Z',
            保存工程文件: 'Ctrl + S',
            导入素材: 'Ctrl + I',
            导出: 'Ctrl + E',
          }).map(([a, b]) => (
            <div key={a}>
              {a}
              <kbd>{b}</kbd>
            </div>
          ))}
        </div>
      ) : (
        <div className="help">
          <h4>剪辑视频与修图</h4>
          <p>
            首次导入图片或视频会替换未修改的示例，也可通过菜单新建项目。导入的素材会加入时间线，点击素材可再次使用。拖动片段两端调整时长，拖动片段改变顺序。悬停素材时选择画中画图标，可叠加另一层画面。
          </p>
          <h4>调整画面</h4>
          <p>
            在播放器内拖动图层，在「画面」中缩放、旋转或添加关键帧。「调节」可调整色温和亮度。图片可在「局部修图」中涂鸦、模糊或添加马赛克。修好图片后，选择「导出
            → 图片」保存当前画面。
          </p>
          <h4>生成字幕</h4>
          <p>在「字幕」中选择语言和声音来源，识别后点击每行字幕校对，也可以手动输入或导入 SRT、VTT 文件。</p>
          <h4>保存与隐私</h4>
          <p>
            最近一个草稿自动保存在当前浏览器。请用「保存工程文件」备份。字幕识别与视频编码会发送音频或画面至本应用服务器，较大或无法解码的素材也可能整段上传以提取音轨。处理结束后服务器会清理临时文件。
          </p>
        </div>
      )}
    </Dialog>
  )
}
