export type VideoEncoding = {
  width: number
  height: number
  fps: number
  frames: number
  quality: 'normal' | 'high'
  draw: (frame: number) => Promise<HTMLCanvasElement>
  audio: Blob | null
  progress: (fraction: number) => void
  signal: AbortSignal
}

function jpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob?.type === 'image/jpeg') resolve(blob)
        else reject(new Error('无法生成画面，请降低导出分辨率后重试'))
      },
      'image/jpeg',
      quality,
    )
  })
}

async function post(url: string, body: Blob | undefined, signal: AbortSignal) {
  const response = await fetch(url, { method: 'POST', body, signal })
  if (!response.ok) {
    const msg = await response.json().catch(() => null)
    throw new Error(
      msg?.error ||
        (response.status === 413 ? '文件过大，请缩短视频后重试' : '导出服务暂时不可用，请稍后再试'),
    )
  }
  return response
}

/**
 * The server consumes JPEGs in timeline order. At most one packet is uploading
 * and one is being assembled. This bounds memory independently of video length.
 */
export async function encodeVideo(options: VideoEncoding): Promise<Blob> {
  const { width, height, fps, frames, quality, draw, audio, progress, signal } = options
  signal.throwIfAborted()
  progress(0)
  const params = JSON.stringify({ width, height, fps, frames, quality })
  const init = await post('/api/export', new Blob([params], { type: 'application/json' }), signal)
  const { id } = await init.json()
  const url = '/api/export/' + encodeURIComponent(id)
  const cancel = () => {
    void fetch(url, { method: 'DELETE', keepalive: true }).catch(() => {})
  }
  signal.addEventListener('abort', cancel, { once: true })
  try {
    if (audio) await post(url + '/audio', audio, signal)
    progress(0.025)
    let previous = Promise.resolve()
    let first = 0
    let bytes = 0
    let parts: BlobPart[] = []
    let failure: unknown
    for (let i = 0; i < frames; ++i) {
      signal.throwIfAborted()
      if (failure) throw failure
      const canvas = await draw(i)
      if (canvas.width !== width || canvas.height !== height) throw new Error('画面尺寸与导出设置不一致')
      const image = await jpeg(canvas, quality === 'high' ? 0.965 : 0.913)
      const prefix = new ArrayBuffer(4)
      new DataView(prefix).setUint32(0, image.size)
      parts.push(prefix, image)
      bytes += image.size + 4
      if (i + 1 === frames || i - first >= 23 || bytes >= 2.5 * 1024 * 1024) {
        await previous
        if (failure) throw failure
        const packet = new Blob(parts, { type: 'application/octet-stream' })
        previous = post(url + '/frames?from=' + first, packet, signal).then(
          () => {},
          (err) => {
            failure = err
          },
        )
        first = i + 1
        parts = []
        bytes = 0
      }
      progress(0.025 + (0.915 * (i + 1)) / frames)
    }
    await previous
    if (failure) throw failure
    progress(0.955)
    const response = await post(url + '/finish', undefined, signal)
    if (!response.headers.get('Content-Type')?.startsWith('video/mp4'))
      throw new Error('未收到 MP4 文件，请重新导出')
    progress(0.985)
    const result = await response.blob()
    if (!result.size) throw new Error('视频文件为空，请检查素材后重试')
    progress(1)
    return result
  } catch (err) {
    if (!signal.aborted) cancel()
    throw err
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}
