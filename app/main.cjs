const { app, BrowserWindow, dialog, ipcMain, shell } = require('electron')
const { spawn } = require('node:child_process')
const { randomBytes } = require('node:crypto')
const fs = require('node:fs')
const net = require('node:net')
const path = require('node:path')

const root = app.isPackaged ? process.resourcesPath : path.join(__dirname, '..')
// Tests point this at a throwaway folder so they never touch the real library.
if (process.env.KUMO_DATA) app.setPath('userData', path.resolve(process.env.KUMO_DATA))
const dataDir = path.join(app.getPath('userData'), 'engine')
const token = randomBytes(32).toString('hex')

let win, engine, origin, quitting = false

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus() } })
  app.whenReady().then(start)
}
app.on('window-all-closed', () => app.quit())
app.on('before-quit', () => { quitting = true; engine?.stdin.end() })

function start() {
  win = new BrowserWindow({
    width: 1360, height: 860, minWidth: 960, minHeight: 560,
    backgroundColor: '#11141b', show: false, icon: path.join(__dirname, 'icon.png'),
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#00000000', symbolColor: '#aab1c2', height: 44 },
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  })
  win.removeMenu()
  win.once('ready-to-show', () => win.show())
  win.loadFile(path.join(__dirname, 'splash.html'))
  win.webContents.setWindowOpenHandler(({ url }) => { openWeb(url); return { action: 'deny' } })
  win.webContents.on('will-navigate', (e, url) => { if (!origin || new URL(url).origin !== origin) { e.preventDefault(); openWeb(url) } })
  win.webContents.on('before-input-event', (e, k) => {
    if (k.type === 'keyDown' && k.key === 'F12') win.webContents.toggleDevTools()
  })
  win.webContents.session.setPermissionRequestHandler((_w, permission, done) => done(permission === 'fullscreen'))
  startEngine()
}

function openWeb(url) { if (/^https?:\/\//i.test(url)) shell.openExternal(url) }

function startEngine() {
  fs.mkdirSync(dataDir, { recursive: true })
  const bundled = path.join(root, 'runtime', 'bin', 'java.exe')
  const java = fs.existsSync(bundled) ? bundled : 'java'
  const lib = app.isPackaged ? path.join(root, 'engine') : null
  const jars = lib
    ? ['kumo-host.jar', 'Suwayomi-Server.jar', 'nanohttpd-2.3.1.jar'].map((f) => path.join(lib, f))
    : [path.join(root, 'engine/dist/kumo-host.jar'), path.join(root, 'engine/vendor/Suwayomi-Server.jar'), path.join(root, 'engine/vendor/nanohttpd-2.3.1.jar')]
  const ui = path.join(root, app.isPackaged ? 'ui' : 'ui/dist')
  const log = fs.createWriteStream(path.join(dataDir, 'engine.log'))
  const tail = []
  engine = spawn(java, [
    '-Xmx1g', '-Xss4m', '-Dfile.encoding=UTF-8', '-Dstdout.encoding=UTF-8', '-Dstderr.encoding=UTF-8',
    '-cp', jars.join(path.delimiter), 'kumo.host.MainKt', '--data', dataDir, '--ui', ui, '--watch-stdin', 'true',
  ], { env: { ...process.env, KUMO_TOKEN: token }, windowsHide: true })

  let buffer = ''
  const read = (chunk) => {
    log.write(chunk)
    buffer += chunk
    const lines = buffer.split(/\r?\n/)
    buffer = lines.pop()
    for (const line of lines) {
      tail.push(line); if (tail.length > 12) tail.shift()
      const m = /^KUMO_LISTENING (\d+)$/.exec(line)
      if (m) {
        origin = `http://127.0.0.1:${m[1]}`
        win.loadURL(`${origin}/login?token=${token}`)
      }
    }
  }
  engine.stdout.setEncoding('utf8').on('data', read)
  engine.stderr.setEncoding('utf8').on('data', (c) => log.write(c))
  engine.stdin.on('error', () => {})
  const failed = (why) => {
    if (quitting) return
    quitting = true
    dialog.showErrorBox('Kumo’s engine stopped', `${why}\n\nThe log is at ${path.join(dataDir, 'engine.log')}\n\n${tail.slice(-4).join('\n')}`)
    app.quit()
  }
  engine.on('error', (e) => failed(e.code === 'ENOENT' ? 'Java was not found.' : e.message))
  engine.on('exit', (code) => failed(`It exited with code ${code}.`))
}

// ---- mpv, for formats Chromium can't decode ----

const configFile = () => path.join(app.getPath('userData'), 'desktop.json')
const config = () => { try { return JSON.parse(fs.readFileSync(configFile(), 'utf8')) } catch { return {} } }

function findMpv() {
  const names = (process.env.PATH || '').split(path.delimiter).flatMap((d) => [path.join(d, 'mpv.exe'), path.join(d, 'mpv')])
  return [config().mpv, ...names, path.join(app.getPath('home'), 'scoop/apps/mpv/current/mpv.exe'), 'C:\\Program Files\\mpv\\mpv.exe', 'C:\\Program Files\\MPV Player\\mpv.exe']
    .find((p) => p && fs.existsSync(p) && fs.statSync(p).isFile()) || null
}

const trusted = (e) => origin && new URL(e.senderFrame.url).origin === origin
const handle = (name, fn) => ipcMain.handle(name, (e, arg) => { if (!trusted(e)) throw new Error('Forbidden'); return fn(arg) })

handle('info', () => ({ version: app.getVersion(), mpv: findMpv(), dataDir }))
handle('open-web', (url) => openWeb(String(url)))
handle('open-data', () => shell.openPath(dataDir))
handle('pick-folder', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Choose a video folder', properties: ['openDirectory'] })
  return r.canceled ? null : r.filePaths[0]
})
handle('pick-mpv', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Choose mpv', filters: [{ name: 'mpv', extensions: ['exe'] }], properties: ['openFile'] })
  if (!r.canceled) fs.writeFileSync(configFile(), JSON.stringify({ ...config(), mpv: r.filePaths[0] }))
  return findMpv()
})
handle('play-mpv', ({ url, title, start, subtitles = [], audio = [] }) => {
  const mpv = findMpv()
  if (!mpv) throw new Error('mpv is not installed')
  const media = (u) => { if (!/^\/media\/[0-9a-f]{40}(\.[a-z0-9]{2,4})?$/.test(u)) throw new Error('Bad address'); return origin + u }
  const pipe = `\\\\.\\pipe\\kumo-mpv-${randomBytes(8).toString('hex')}`
  const child = spawn(mpv, [
    '--force-window=immediate', `--force-media-title=${String(title)}`, `--input-ipc-server=${pipe}`,
    ...(start > 0 ? [`--start=${Number(start)}`] : []),
    ...subtitles.map((u) => `--sub-file=${media(u)}`), ...audio.map((u) => `--audio-file=${media(u)}`),
    '--', media(url),
  ], { stdio: 'ignore' })
  return new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('spawn', () => { followMpv(pipe, child); resolve(true) })
  })
})

/** Reports mpv's position back so progress is saved whichever player is used. */
function followMpv(pipe, child) {
  const state = { position: 0, duration: 0 }
  let tries = 0, socket, buffer = ''
  const send = (done) => { if (!win?.isDestroyed()) win.webContents.send('mpv', { ...state, done }) }
  const connect = () => {
    if (child.exitCode !== null || tries++ > 40) return
    socket = net.connect(pipe)
    socket.on('error', () => setTimeout(connect, 250))
    socket.on('connect', () => ['time-pos', 'duration'].forEach((p, i) => socket.write(JSON.stringify({ command: ['observe_property', i + 1, p] }) + '\n')))
    socket.on('data', (d) => {
      buffer += d
      const lines = buffer.split('\n'); buffer = lines.pop()
      for (const l of lines) {
        try {
          const m = JSON.parse(l)
          if (m.event === 'property-change' && typeof m.data === 'number') state[m.name === 'duration' ? 'duration' : 'position'] = m.data
        } catch {}
      }
    })
  }
  connect()
  const timer = setInterval(() => send(false), 5000)
  child.on('exit', () => { clearInterval(timer); socket?.destroy(); send(true) })
}
