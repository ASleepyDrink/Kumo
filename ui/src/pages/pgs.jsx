import { useEffect, useRef } from 'react'

// Blu-ray subtitles are pictures rather than text. The engine sends them 20 seconds at a time, as they are in the file.

const STEP = 20

/** Splits the raw data into moments: what is on screen from `t` until the next one. */
function read(buffer) {
  const b = new Uint8Array(buffer), v = new DataView(buffer), out = []
  let palettes = {}, objects = {}, now = null, part = null
  for (let o = 0; o + 13 <= b.length;) {
    if (b[o] !== 0x50 || b[o + 1] !== 0x47) break
    const t = v.getUint32(o + 2) / 90000, type = b[o + 10], size = v.getUint16(o + 11), p = o + 13, end = p + size
    if (end > b.length) break
    if (type === 0x16) {
      if (b[p + 7] & 0x80) { palettes = {}; objects = {} }
      now = { t, w: v.getUint16(p), h: v.getUint16(p + 2), palette: b[p + 9], items: [] }
      for (let i = 0, q = p + 11; i < b[p + 10] && q + 8 <= end; i++) {
        now.items.push({ id: v.getUint16(q), x: v.getUint16(q + 4), y: v.getUint16(q + 6) })
        q += b[q + 3] & 0x80 ? 16 : 8
      }
    } else if (type === 0x14) {
      const colours = new Uint32Array(palettes[b[p]] ?? 256)
      for (let q = p + 2; q + 5 <= end; q += 5) colours[b[q]] = colour(b[q + 1], b[q + 2], b[q + 3], b[q + 4], now?.h)
      palettes = { ...palettes, [b[p]]: colours }
    } else if (type === 0x15) {
      const id = v.getUint16(p), first = b[p + 3] & 0x80
      if (first) { part = { w: v.getUint16(p + 7), h: v.getUint16(p + 9), data: [b.subarray(p + 11, end)] }; objects = { ...objects, [id]: part } } else part?.data.push(b.subarray(p + 4, end))
    } else if (type === 0x80 && now) {
      out.push({ ...now, colours: palettes[now.palette], items: now.items.map((i) => ({ ...i, picture: objects[i.id] })).filter((i) => i.picture) })
      now = null
    }
    o = end
  }
  return out
}

/** Video colours to the screen's, packed the way canvas pixels are stored. */
function colour(y, cr, cb, a, height) {
  const l = 1.164 * (y - 16), r = cr - 128, u = cb - 128, hd = !(height < 720)
  const c = (x) => Math.max(0, Math.min(255, Math.round(x)))
  return ((a << 24) | (c(l + (hd ? 2.112 : 2.017) * u) << 16) | (c(l - (hd ? 0.213 : 0.392) * u - (hd ? 0.533 : 0.813) * r) << 8) | c(l + (hd ? 1.793 : 1.596) * r)) >>> 0
}

function paint(g, item, colours) {
  const { w, h, data } = item.picture
  if (!w || !h) return
  const size = data.reduce((n, d) => n + d.length, 0), b = data.length > 1 ? new Uint8Array(size) : data[0]
  if (data.length > 1) data.reduce((n, d) => (b.set(d, n), n + d.length), 0)
  const image = new ImageData(w, h), px = new Uint32Array(image.data.buffer)
  for (let i = 0, x = 0, y = 0; i < b.length && y < h;) {
    let c = b[i++], n = 1
    if (!c) {
      const f = b[i++]
      if (!f) { x = 0; y++; continue }
      n = f & 0x40 ? ((f & 0x3f) << 8) | b[i++] : f & 0x3f
      c = f & 0x80 ? b[i++] : 0
    }
    px.fill(colours[c], y * w + x, y * w + Math.min(w, x + n))
    x += n
  }
  // Drawn through its own canvas so see-through edges blend with anything beneath.
  const own = new OffscreenCanvas(w, h)
  own.getContext('2d').putImageData(image, 0, 0)
  g.drawImage(own, item.x, item.y)
}

/** Picture subtitles laid over the video, in step with it. */
export function PictureSubtitles({ url, video, onError }) {
  const ref = useRef()
  useEffect(() => {
    const pieces = new Map(), tries = new Map(), ready = new Set()
    let shown = null, gone = false
    const want = (n) => {
      if (pieces.has(n) || (tries.get(n) ?? 0) > 2) return
      pieces.set(n, [])
      fetch(`${url}?at=${n * STEP}`).then((r) => { if (!r.ok) throw new Error(); return r.arrayBuffer() })
        .then((d) => { pieces.set(n, read(d)); ready.add(n) })
        .catch(() => { const k = (tries.get(n) ?? 0) + 1; tries.set(n, k); if (gone) return; if (k > 2) onError?.(); else setTimeout(() => pieces.delete(n), 1500 * k) })
    }
    const draw = () => {
      const v = video.current, c = ref.current
      if (!v || !c) return
      const t = v.currentTime, n = Math.floor(t / STEP)
      want(n)
      if (ready.has(n) && t + STEP < (v.duration || 0)) want(n + 1)
      const now = pieces.get(n)?.findLast((s) => s.t <= t) ?? null
      if (now === shown) return
      shown = now
      const g = c.getContext('2d')
      g.clearRect(0, 0, c.width, c.height)
      if (!now?.items.length || !now.colours) return
      if (c.width !== now.w || c.height !== now.h) { c.width = now.w; c.height = now.h }
      now.items.forEach((i) => paint(g, i, now.colours))
    }
    draw()
    const timer = setInterval(draw, 40)
    return () => { gone = true; clearInterval(timer) }
  }, [url]) // eslint-disable-line
  return <canvas ref={ref} className="picture-subs" aria-hidden="true" />
}
