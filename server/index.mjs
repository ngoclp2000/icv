import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { Server } from 'socket.io'

const dist = new URL('../dist/', import.meta.url)
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
}

const server = createServer(async (req, res) => {
  const path = req.url?.split('?')[0]
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self)')
  if (path === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'text/plain' }).end('ok')
    return
  }

  const file = path === '/' ? 'index.html' :
    /^\/assets\/[\w.-]+$/.test(path ?? '') && mime[extname(path)] ? path.slice(1) : null

  if (!file || !['GET', 'HEAD'].includes(req.method)) {
    res.writeHead(404).end()
    return
  }
  try {
    const content = await readFile(new URL(file, dist))
    res.writeHead(200, {
      'Content-Type': mime[extname(file)],
      'Cache-Control': file === 'index.html' ? 'no-cache' : 'public, max-age=31536000, immutable',
    }).end(req.method === 'HEAD' ? undefined : content)
  } catch (error) {
    res.writeHead(error.code === 'ENOENT' ? 404 : 500).end()
  }
})

let iceServers
try {
  iceServers = JSON.parse(process.env.ICE_SERVERS || '[{"urls":"stun:stun.l.google.com:19302"}]')
  if (!Array.isArray(iceServers)) throw new Error('Expected an array')
} catch {
  throw new Error('ICE_SERVERS must be a JSON array of WebRTC ICE servers.')
}

const io = new Server(server, {
  maxHttpBufferSize: 48 * 1024,
  allowRequest(req, done) {
    const origin = req.headers.origin
    const host = process.env.PUBLIC_ORIGIN || req.headers.host
    // Requests from localhost/Vite are only accepted by matching hostname.
    try {
      const allowed = !origin || (process.env.PUBLIC_ORIGIN
        ? origin === host
        : new URL(origin).host === host ||
          ['localhost', '127.0.0.1'].includes(new URL(origin).hostname) &&
          /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host))
      done(null, allowed)
    } catch {
      done(null, false)
    }
  },
})
const rooms = new Map()
const roomIdPattern = /^[a-f0-9]{32}$/
const idleLifetime = 12 * 60 * 60 * 1000
const cleanName = value => typeof value === 'string' ? value.trim().slice(0, 32) : ''
const members = room => [...room.members.values()]
const peerOf = (room, id) => [...room.members.keys()].find(memberId => memberId !== id)

function finishCall(roomId, room, reason) {
  if (!room.call) return
  const { id, timer } = room.call
  clearTimeout(timer)
  room.call = null
  io.to(roomId).emit('call:ended', { id, reason })
}

function leave(socket) {
  const roomId = socket.data.roomId
  const room = rooms.get(roomId)
  if (!room?.members.delete(socket.id)) return
  socket.leave(roomId)
  socket.data.roomId = null
  room.touchedAt = Date.now()
  finishCall(roomId, room, 'left')
  io.to(roomId).emit('room:members', members(room))
}

io.on('connection', socket => {
  let eventCount = 0
  let intervalStart = Date.now()
  socket.use((_, next) => {
    if (Date.now() - intervalStart >= 10_000) {
      intervalStart = Date.now()
      eventCount = 0
    }
    if (++eventCount > 150) {
      socket.disconnect(true)
      return
    }
    next()
  })

  socket.on('room:join', (data, ack) => {
    if (typeof ack !== 'function') return
    if (typeof data?.roomId !== 'string' || !roomIdPattern.test(data.roomId)) return ack({ error: 'Link phòng không hợp lệ.' })
    const { roomId } = data
    const name = cleanName(data.name) || 'Khách'
    let room = rooms.get(roomId)
    if (room?.members.size >= 2 && !room.members.has(socket.id)) {
      return ack({ error: 'Phòng đã đủ 2 người. Hãy thử lại sau.' })
    }
    if (!room && rooms.size >= 1000) return ack({ error: 'Máy chủ đang bận. Hãy thử lại sau.' })
    if (socket.data.roomId && socket.data.roomId !== roomId) leave(socket)
    if (!room) {
      room = { members: new Map(), messages: [], touchedAt: Date.now(), call: null }
      rooms.set(roomId, room)
    }
    room.members.set(socket.id, { id: socket.id, name })
    socket.data.roomId = roomId
    socket.join(roomId)
    ack({ members: members(room), messages: room.messages, iceServers })
    socket.to(roomId).emit('room:members', members(room))
  })

  socket.on('room:name', (value, ack) => {
    if (typeof ack !== 'function') return
    const roomId = socket.data.roomId
    const room = rooms.get(roomId)
    const member = room?.members.get(socket.id)
    const name = cleanName(value)
    if (!member || !name) return ack({ error: 'Không thể cập nhật tên.' })
    member.name = name
    io.to(roomId).emit('room:members', members(room))
    ack({})
  })

  socket.on('chat:send', (data, ack) => {
    if (typeof ack !== 'function') return
    const roomId = socket.data.roomId
    const room = rooms.get(roomId)
    const author = room?.members.get(socket.id)
    const text = typeof data?.text === 'string' ? data.text.trim() : ''
    const clientId = data?.id
    if (!author || !text || text.length > 2000 || typeof clientId !== 'string' ||
      !/^[a-f0-9-]{36}$/.test(clientId)) {
      return ack({ error: 'Tin nhắn không hợp lệ hoặc bạn đã rời phòng.' })
    }
    const existing = room.messages.find(message => message.id === clientId)
    if (existing) return ack(existing.senderId === author.id ? {} : { error: 'Mã tin nhắn đã tồn tại.' })

    const message = { id: clientId, senderId: author.id, name: author.name, text, time: Date.now() }
    room.messages.push(message)
    if (room.messages.length > 100) room.messages.shift()
    io.to(roomId).emit('chat:message', message)
    ack({})
  })

  socket.on('call:start', ack => {
    if (typeof ack !== 'function') return
    const roomId = socket.data.roomId
    const room = rooms.get(roomId)
    if (room?.members.size !== 2) return ack({ error: 'Hãy mời thêm một người vào phòng.' })
    if (room.call) return ack({ error: 'Phòng đang có một cuộc gọi.' })
    const id = randomUUID()
    const callee = peerOf(room, socket.id)
    room.call = {
      id, caller: socket.id, callee, accepted: false,
      timer: setTimeout(() => finishCall(roomId, room, 'expired'), 35_000),
    }
    ack({ id })
    io.to(callee).emit('call:incoming', { id, name: room.members.get(socket.id).name })
  })

  socket.on('call:accept', (id, ack) => {
    if (typeof ack !== 'function') return
    const room = rooms.get(socket.data.roomId)
    const call = room?.call
    if (call?.id !== id || call.callee !== socket.id || call.accepted) {
      return ack({ error: 'Cuộc gọi đã kết thúc.' })
    }
    clearTimeout(call.timer)
    call.accepted = true
    ack({})
    io.to(call.caller).emit('call:accepted', { id })
  })

  socket.on('call:signal', data => {
    const room = rooms.get(socket.data.roomId)
    const call = room?.call
    if (!call?.accepted || call.id !== data?.id) return
    const { description, candidate } = data
    if (description && (typeof description.sdp !== 'string' ||
      description.type !== (call.caller === socket.id ? 'offer' : 'answer'))) return
    if (!description && (!candidate || typeof candidate.candidate !== 'string')) return
    io.to(peerOf(room, socket.id)).emit('call:signal', { id: call.id, description, candidate })
  })

  socket.on('call:media', data => {
    const room = rooms.get(socket.data.roomId)
    if (!room?.call?.accepted || room.call.id !== data?.id ||
      !['audio', 'video'].includes(data.kind) || typeof data.enabled !== 'boolean') return
    io.to(peerOf(room, socket.id)).emit('call:media', { id: data.id, kind: data.kind, enabled: data.enabled })
  })

  socket.on('call:end', id => {
    const roomId = socket.data.roomId
    const room = rooms.get(roomId)
    if (room?.call?.id === id && room.call) {
      const reason = room.call.accepted ? 'ended' : room.call.callee === socket.id ? 'declined' : 'cancelled'
      finishCall(roomId, room, reason)
    }
  })

  socket.on('disconnect', () => leave(socket))
})

setInterval(() => {
  const now = Date.now()
  for (const [id, room] of rooms) {
    if (room.members.size === 0 && now - room.touchedAt > idleLifetime) rooms.delete(id)
  }
}, 60_000).unref()

const port = Number(process.env.PORT || 3000)
server.listen(port, '0.0.0.0', () => console.log(`ICV listening on port ${server.address().port}`))
