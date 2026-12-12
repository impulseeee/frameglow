import express from 'express'
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { createReadStream } from 'node:fs'
import { createServer as httpServer } from 'node:http'
import { mkdtemp, open, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { pipeline } from 'node:stream/promises'

const app = express()
const root = fileURLToPath(new URL('.', import.meta.url))
const MiB = 1024 ** 2
const jobs = new Map()
const active = new Set()
const ffmpeg = ['-nostdin', '-loglevel', 'error', '-hide_banner']
const demuxers =
  'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,ogg,aac,wav,mp3,flac,aiff,avi,mpeg,mpegts,asf,flv,amr,caf,ac3,eac3,w64,au,ape'
const problem = (status, message) => Object.assign(new Error(message), { status, publicMessage: message })
const reject = (message) => {
  throw problem(400, message)
}

app.disable('x-powered-by')
app.use('/api', (req, res, next) => {
  res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
  const origin = req.get('origin')
  if (origin && req.get('sec-fetch-site') !== 'same-origin') {
    let host
    try {
      host = new URL(origin).host
    } catch {}
    if (host !== req.get('host')) throw problem(403, '请在编辑器所在页面操作')
  }
  next()
})

// Write uploads to private temporary files with backpressure. No filenames,
// paths, codec options or command arguments are taken directly from a client.
async function upload(req, path, limit) {
  const tooLarge = () => problem(413, '文件过大，请截取较短片段后重试')
  if (Number(req.get('content-length')) > limit) throw tooLarge()
  const file = await open(path, 'wx', 0o600)
  let n = 0
  try {
    for await (const data of req.iterator({ destroyOnReturn: false })) {
      n += data.length
      if (n > limit) throw tooLarge()
      await file.writeFile(data)
    }
    if (!n || !req.complete) reject('未收到完整的音频文件')
  } finally {
    await file.close()
  }
}

function execute(task, command, args, timeoutMs) {
  task.signal.throwIfAborted()
  const child = spawn(command, args, { cwd: root, stdio: ['pipe', 'pipe', 'pipe'] })
  let output = '',
    error = ''
  child.stdout.setEncoding('utf8').on('data', (data) => {
    output += data
    if (output.length > 8 * MiB) child.kill('SIGKILL')
  })
  child.stderr.setEncoding('utf8').on('data', (data) => {
    error = (error + data).slice(-4096)
  })
  // A failed encoder closes its pipe before the child close event.
  child.stdin.on('error', () => {})
  const stop = () => {
    // A waiting FFmpeg image pipe can otherwise outlive an aborted export.
    child.stdin.destroy()
    child.kill(command === 'ffmpeg' ? 'SIGKILL' : 'SIGTERM')
  }
  task.signal.addEventListener('abort', stop, { once: true })
  const timer = setTimeout(() => task.abort(), timeoutMs)
  const done = new Promise((resolve) => {
    child.on('error', (err) => {
      error = err.code
    })
    child.once('close', (code) => {
      clearTimeout(timer)
      task.signal.removeEventListener('abort', stop)
      resolve({ ok: code === 0, output, error })
    })
  })
  return { child, done }
}

async function sendFile(path, type, res) {
  const { size } = await stat(path)
  res.type(type).set('Content-Length', String(size))
  await pipeline(createReadStream(path), res)
}

async function audioRequest(req, res, recognize) {
  if (active.size >= 3) throw problem(429, '音频正在处理中，请稍后再试')
  const task = new AbortController()
  active.add(task)
  res.once('close', () => {
    if (!res.writableFinished) task.abort()
  })
  let dir
  try {
    dir = await mkdtemp(join(tmpdir(), 'zhen-audio-'))
    const input = join(dir, 'input.wav')
    await upload(req, input, recognize ? 128 * MiB : 1024 * MiB)
    if (recognize) {
      const lang = req.query.language ?? 'auto'
      if (!['auto', 'zh', 'en'].includes(lang)) reject('请选择自动、中文或英文')
      const args = ['asr/transcribe.py', input, lang]
      const result = await execute(task, 'python3', args, 30 * 60_000).done
      if (task.signal.aborted) throw problem(504, '识别超时，请缩短音频后重试')
      if (!result.ok) {
        if (result.error.includes('asr/install.py'))
          throw problem(503, '尚未安装本地语音模型，请在服务器执行 python3 asr/install.py')
        throw problem(422, '识别失败，请检查音频是否为 16 kHz 的单声道 WAV 文件')
      }
      const cues = JSON.parse(result.output)
      if (!Array.isArray(cues)) throw problem(502, '语音引擎未能返回字幕')
      res.json(cues)
    } else {
      const output = join(dir, 'decoded.wav')
      const limit = 640 * MiB
      const result = await execute(
        task,
        'ffmpeg',
        [
          ...ffmpeg,
          '-protocol_whitelist',
          'file',
          '-format_whitelist',
          demuxers,
          '-threads',
          '2',
          '-i',
          input,
          '-map',
          '0:a:0',
          '-vn',
          '-sn',
          '-dn',
          '-ar',
          req.query.rate === '16000' ? '16000' : '44100',
          '-ac',
          req.query.mono === '1' ? '1' : '2',
          '-c:a',
          'pcm_s16le',
          '-fs',
          String(limit),
          output,
        ],
        180_000,
      ).done
      if (/matches no streams|does not contain any stream/.test(result.error)) return res.sendStatus(204)
      if (!result.ok) throw problem(422, '无法解码音频，请使用常见的音频或视频格式')
      if ((await stat(output)).size >= limit) throw problem(413, '音频时长超过上限，请分段导入')
      await sendFile(output, 'audio/wav', res)
    }
  } finally {
    active.delete(task)
    if (dir) await rm(dir, { recursive: true, force: true })
  }
}
app.post('/api/decode', (req, res) => audioRequest(req, res, false))
app.post('/api/recognize', (req, res) => audioRequest(req, res, true))

// The job UUID is a one-time capability. Sessions live in memory only and
// disappear on cancellation, page disconnect, failed encoding or idle timeout.
async function dispose(job) {
  if (!jobs.delete(job.id)) return
  job.task.abort()
  if (job.encoder) await job.encoder.done
  if (job.dir) await rm(job.dir, { recursive: true, force: true })
}
const reap = () => {
  for (const job of jobs.values()) {
    if (job.task.signal.aborted || (!job.busy && Date.now() - job.last > 180_000))
      dispose(job).catch(() => {})
  }
}
setInterval(reap, 20_000).unref()

app.post('/api/export', express.json({ limit: '2kb' }), async (req, res) => {
  const { width, height, fps, frames, quality } = req.body || {}
  if (
    ![width, height, fps, frames].every(Number.isInteger) ||
    width < 2 ||
    height < 2 ||
    width > 4096 ||
    height > 4096 ||
    width % 2 ||
    height % 2 ||
    width * height > 10_000_000 ||
    fps < 1 ||
    fps > 60 ||
    frames < 1 ||
    frames > fps * 3600 ||
    !['normal', 'high'].includes(quality)
  )
    reject('请使用偶数尺寸、1 到 60 帧每秒和一小时以内的时长')
  if (jobs.size >= 3) throw problem(429, '当前导出任务较多，请稍后重试')
  const id = randomUUID()
  const job = {
    id,
    width,
    height,
    fps,
    frames,
    quality,
    count: 0,
    last: Date.now(),
    task: new AbortController(),
  }
  jobs.set(id, job)
  try {
    job.dir = await mkdtemp(join(tmpdir(), 'zhen-export-'))
    job.mp4 = join(job.dir, 'render.mp4')
    if (res.destroyed) return await dispose(job)
    res.json({ id })
  } catch (err) {
    await dispose(job)
    throw err
  }
})

app.delete('/api/export/:id', async (req, res) => {
  const job = jobs.get(req.params.id)
  if (job) await dispose(job)
  res.sendStatus(204)
})

function encoder(job) {
  const args = [
    ...ffmpeg,
    '-xerror',
    '-f',
    'image2pipe',
    '-framerate',
    String(job.fps),
    '-vcodec',
    'mjpeg',
    '-threads',
    '2',
    '-max_pixels',
    '10000000',
    '-i',
    'pipe:0',
  ]
  const duration = (job.frames / job.fps).toFixed(8)
  if (job.audio)
    args.push(
      '-f',
      'wav',
      '-i',
      job.audio,
      '-map',
      '0:v',
      '-map',
      '1:a:0',
      '-c:a',
      'aac',
      '-b:a',
      '192k',
      '-af',
      'apad=whole_dur=' + duration,
    )
  // Convert browser JPEG levels to explicitly tagged, TV-range HD video.
  args.push(
    '-t',
    duration,
    '-filter_threads',
    '2',
    '-vf',
    'scale=iw:ih:in_range=full:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709,setsar=1,format=yuv420p',
    '-colorspace',
    'bt709',
    '-color_primaries',
    'bt709',
    '-color_trc',
    'bt709',
    '-color_range',
    'tv',
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    job.quality === 'high' ? '17' : '22',
    '-pix_fmt',
    'yuv420p',
    '-threads',
    '3',
    '-movflags',
    '+faststart',
    '-fs',
    String(2048 * MiB),
    job.mp4,
  )
  return execute(job.task, 'ffmpeg', args, 2 * 3600_000)
}

function verifyJpeg(buf, job) {
  // The browser writes baseline or progressive JPEG. Check the SOF size before
  // sending frames to the decoder instead of relying on client metadata.
  if (buf.length < 16 || buf.readUInt16BE(0) !== 0xffd8 || buf.readUInt16BE(buf.length - 2) !== 0xffd9)
    return false
  let i = 2
  while (i + 9 < buf.length && buf[i] === 0xff) {
    const marker = buf[i + 1]
    const len = buf.readUInt16BE(i + 2)
    if (len < 2 || marker === 0xda || i + len + 2 > buf.length) return false
    if (marker === 0xc0 || marker === 0xc2)
      return buf.readUInt16BE(i + 5) === job.height && buf.readUInt16BE(i + 7) === job.width
    i += len + 2
  }
  return false
}

async function appendFrames(job, req) {
  if (String(job.count) !== req.query.from) reject('帧序号不连续，请重新导出')
  const packet = req.body
  if (!Buffer.isBuffer(packet) || !packet.length) reject('没有收到画面')
  let pos = 0
  const frames = []
  while (pos + 4 <= packet.length) {
    const size = packet.readUInt32BE(pos)
    pos += 4
    const frame = packet.subarray(pos, pos + size)
    if (frame.length !== size || !verifyJpeg(frame, job)) reject('帧数据不完整或尺寸不匹配')
    frames.push(frame)
    if (frames.length > 32) reject('单批画面过多')
    pos += size
  }
  if (pos !== packet.length || job.count + frames.length > job.frames) reject('导出的帧数不正确')
  job.encoder ??= encoder(job)
  const { child } = job.encoder
  try {
    await new Promise((resolve, reject) => {
      child.stdin.write(Buffer.concat(frames), (err) => (err ? reject(err) : resolve()))
    })
  } catch {
    throw problem(422, '画面编码中断，请尝试降低分辨率或缩短视频')
  }
  job.count += frames.length
}

app.post(
  '/api/export/:id/:action',
  express.raw({ type: (req) => req.params.action === 'frames', limit: '16mb', inflate: false }),
  async (req, res) => {
    const job = jobs.get(req.params.id)
    if (!job) throw problem(410, '导出任务已过期，请重新导出')
    if (job.busy) throw problem(409, '该任务已有数据正在写入')
    job.busy = true
    res.once('close', () => {
      if (!res.writableFinished) dispose(job).catch(() => {})
    })
    try {
      switch (req.params.action) {
        case 'audio':
          if (job.count || job.audio) reject('请在画面之前上传一次音频')
          job.audio = join(job.dir, 'mix.wav')
          await upload(req, job.audio, 640 * MiB)
          res.sendStatus(204)
          break
        case 'frames':
          await appendFrames(job, req)
          res.sendStatus(204)
          break
        case 'finish': {
          if (job.count !== job.frames) reject('导出画面尚未传输完成')
          job.encoder.child.stdin.end()
          const { ok } = await job.encoder.done
          if (!ok) throw problem(422, '编码失败，请检查素材格式及音轨后重试')
          if ((await stat(job.mp4)).size >= 2048 * MiB)
            throw problem(413, '成片超过 2 GB，请降低分辨率或分段导出')
          await sendFile(job.mp4, 'video/mp4', res)
          await dispose(job)
          break
        }
        default:
          reject('未知的导出操作')
      }
    } catch (error) {
      await dispose(job)
      throw error
    } finally {
      job.last = Date.now()
      job.busy = false
    }
  },
)

app.use('/api', (_req, res) => res.status(404).json({ error: '未找到所需接口' }))
app.use((err, req, res, _next) => {
  if (!req.complete) req.resume()
  if (res.headersSent || res.destroyed) return
  const status = err.status || 500
  const message =
    status === 413
      ? '上传内容过大，请降低分辨率或缩短视频'
      : status === 400
        ? '无法读取请求数据'
        : '处理失败，请检查文件或稍后重试'
  res.status(status).json({ error: err.publicMessage || message })
})

const server = httpServer(app)
const dev = process.argv.includes('--dev')
app.get('/frameglow.zip', (_req, res) => res.download(join(root, 'dist', 'frameglow.zip'), 'FrameGlow.zip'))
let vite
if (dev) {
  const { createServer } = await import('vite')
  vite = await createServer({
    server: {
      middlewareMode: true,
      hmr: { server },
      allowedHosts: ['.chatgpt.site'],
      fs: {
        deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/asr/**', '**/work/**', '**/shared/**'],
      },
    },
  })
  app.use(vite.middlewares)
} else {
  app.use(express.static(join(root, 'dist'), { dotfiles: 'deny' }))
}

const port = Number(process.env.PORT || 3000)
server.listen(port, process.env.HOST || '0.0.0.0', () =>
  console.log('帧光 ' + (dev ? '开发' : '预览') + '服务已启动，端口 ' + port),
)
server.requestTimeout = 300_000
async function shutdown() {
  server.close()
  for (const task of active) task.abort()
  await Promise.allSettled([...jobs.values()].map(dispose))
  server.closeAllConnections()
  await vite?.close()
}
process.once('SIGINT', shutdown)
process.once('SIGTERM', shutdown)
