import { ref, shallowRef } from 'vue'

const endings = {
  expired: 'Không có người trả lời.',
  declined: 'Lời mời gọi video đã được từ chối.',
  cancelled: 'Lời mời gọi video đã được hủy.',
  left: 'Người bên kia đã rời phòng.',
  ended: 'Cuộc gọi đã kết thúc.',
}

export function useCall(socket, request, iceServers, notify) {
  const state = ref('idle')
  const callerName = ref('')
  const local = shallowRef(null)
  const remote = shallowRef(null)
  const microphone = ref(true)
  const camera = ref(true)
  const remoteCamera = ref(true)
  const remoteMicrophone = ref(true)
  let callId
  let peer
  let queuedCandidates = []
  let connectionTimer
  let signalQueue = Promise.resolve()

  function reset() {
    clearTimeout(connectionTimer)
    callId = undefined
    peer?.close()
    peer = null
    local.value?.getTracks().forEach(track => track.stop())
    local.value = remote.value = null
    microphone.value = camera.value = remoteCamera.value = remoteMicrophone.value = true
    queuedCandidates = []
    state.value = 'idle'
  }

  function end() {
    if (callId && socket.connected) socket.emit('call:end', callId)
    reset()
  }

  function fail(message) {
    end()
    notify(message, 'error')
  }

  async function prepare(id) {
    if (!navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection) {
      throw new Error('Hãy mở ICV qua HTTPS và dùng trình duyệt hỗ trợ camera.')
    }
    let stream
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
        audio: { echoCancellation: true, noiseSuppression: true },
      })
    } catch (error) {
      throw new Error(error.name === 'NotAllowedError'
        ? 'Hãy cấp quyền camera và mic để gọi video.'
        : 'Không thể mở camera hoặc mic. Hãy kiểm tra thiết bị rồi thử lại.')
    }
    if (id !== callId) {
      stream.getTracks().forEach(track => track.stop())
      return null
    }

    local.value = stream
    const connection = new RTCPeerConnection({ iceServers: iceServers.value })
    peer = connection
    for (const track of stream.getTracks()) connection.addTrack(track, stream)
    connection.ontrack = event => {
      if (peer === connection) remote.value = event.streams[0]
    }
    connection.onicecandidate = event => {
      if (peer === connection && socket.connected && event.candidate) {
        socket.emit('call:signal', { id, candidate: event.candidate.toJSON() })
      }
    }
    connection.onconnectionstatechange = () => {
      if (peer !== connection) return
      if (connection.connectionState === 'connected') {
        clearTimeout(connectionTimer)
        state.value = 'active'
      }
      if (connection.connectionState === 'failed') fail('Không thể kết nối video giữa hai thiết bị.')
      if (connection.connectionState === 'disconnected') {
        clearTimeout(connectionTimer)
        state.value = 'connecting'
        connectionTimer = setTimeout(() => fail('Kết nối video đã bị gián đoạn.'), 12_000)
      }
    }
    return connection
  }

  function awaitConnection() {
    clearTimeout(connectionTimer)
    connectionTimer = setTimeout(() => fail('Kết nối video quá thời gian chờ.'), 25_000)
  }

  async function start() {
    if (state.value !== 'idle') return
    state.value = 'starting'
    try {
      const { id } = await request('call:start')
      if (state.value !== 'starting') {
        if (socket.connected) socket.emit('call:end', id)
        return
      }
      callId = id
      state.value = 'outgoing'
    } catch (error) {
      if (state.value === 'starting') {
        reset()
        notify(error.message, 'error')
      }
    }
  }

  async function accept() {
    if (state.value !== 'incoming') return
    const id = callId
    state.value = 'connecting'
    try {
      if (!await prepare(id)) return
      await request('call:accept', id)
      if (callId === id && state.value !== 'active') awaitConnection()
    } catch (error) {
      if (id === callId) fail(error.message)
    }
  }

  function toggle(kind) {
    const tracks = kind === 'audio' ? local.value?.getAudioTracks() : local.value?.getVideoTracks()
    if (!tracks?.length) return
    const enabled = kind === 'audio' ? microphone : camera
    enabled.value = !enabled.value
    tracks.forEach(track => { track.enabled = enabled.value })
    socket.emit('call:media', { id: callId, kind, enabled: enabled.value })
  }

  socket.on('call:incoming', ({ id, name }) => {
    callId = id
    callerName.value = name
    state.value = 'incoming'
  })
  socket.on('call:accepted', async ({ id }) => {
    if (callId !== id) return
    state.value = 'connecting'
    try {
      const connection = await prepare(id)
      if (!connection) return
      awaitConnection()
      await connection.setLocalDescription(await connection.createOffer())
      if (callId === id) socket.emit('call:signal', { id, description: connection.localDescription.toJSON() })
    } catch (error) {
      if (callId === id) fail(error.message)
    }
  })
  socket.on('call:signal', ({ id, description, candidate }) => {
    signalQueue = signalQueue.then(async () => {
      if (callId !== id) return
      const connection = peer
      if (!connection || !connection.remoteDescription && !description) {
        if (candidate) queuedCandidates.push(candidate)
        return
      }
      if (candidate) await connection.addIceCandidate(candidate)
      if (!description) return
      await connection.setRemoteDescription(description)
      if (callId !== id) return
      const pending = queuedCandidates
      queuedCandidates = []
      for (const item of pending) await connection.addIceCandidate(item)
      if (description.type === 'offer') {
        await connection.setLocalDescription(await connection.createAnswer())
        if (callId === id) socket.emit('call:signal', { id, description: connection.localDescription.toJSON() })
      }
    }).catch(() => {
      if (callId === id) fail('Không thể thiết lập đường truyền video.')
    })
  })
  socket.on('call:media', ({ id, kind, enabled }) => {
    if (callId !== id) return
    const status = kind === 'audio' ? remoteMicrophone : remoteCamera
    status.value = enabled
  })
  socket.on('call:ended', ({ id, reason }) => {
    if (callId !== id) return
    reset()
    notify(endings[reason] ?? endings.ended)
  })
  socket.on('disconnect', reset)

  return {
    state, callerName, local, remote, microphone, camera, remoteCamera, remoteMicrophone,
    start, accept, end, toggle,
  }
}
