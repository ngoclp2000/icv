<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { NAvatar, NButton, NConfigProvider, NInput, NModal } from 'naive-ui'
import {
  ArrowDown, ArrowRight, AudioLines, Check, Copy, Link2, MessageSquare,
  Mic, MicOff, PhoneOff, Send, Users, Video, VideoOff,
} from 'lucide-vue-next'
import { io } from 'socket.io-client'
import { useCall } from './use-call.js'

const theme = {
  common: {
    primaryColor: '#aa3524', primaryColorHover: '#922c1e', primaryColorPressed: '#762419',
    primaryColorSuppl: '#aa3524', fontFamily: '"Manrope Variable", sans-serif',
    borderRadius: '10px', textColor2: '#272321',
  },
}
const url = new URL(location.href)
const originalRoom = url.searchParams.get('room')
const roomId = /^[a-f0-9]{32}$/.test(originalRoom ?? '') ? originalRoom :
  Array.from(crypto.getRandomValues(new Uint8Array(16)), value => value.toString(16).padStart(2, '0')).join('')
url.searchParams.set('room', roomId)
url.hash = ''
history.replaceState(null, '', url)
const roomCode = roomId.slice(0, 6).toUpperCase()
const socket = io({ autoConnect: false })
const ready = ref(false)
const connectionError = ref('')
const members = ref([])
const messages = ref([])
const iceServers = ref([])
const myId = ref('')
const name = ref(localStorage.getItem('icv.name') || 'Khách')
const draftName = ref('')
const draft = ref('')
const sending = ref(false)
const displayProfile = ref(false)
const displayLink = ref(false)
const copied = ref(false)
const notice = ref(null)
const chatLog = ref(null)
const composer = ref(null)
const profileInput = ref(null)
const localVideo = ref(null)
const remoteVideo = ref(null)
const acceptingButton = ref(null)
const callButton = ref(null)
const hasUnread = ref(false)
let noticeTimer
let copiedTimer
let lastCallState

const peer = computed(() => members.value.find(person => person.id !== myId.value))
const connectionStatus = computed(() => ready.value ? 'Trực tuyến' : connectionError.value ? 'Chưa vào phòng' : 'Đang kết nối')
const initials = value => value.trim().split(/\s+/).slice(0, 2).map(part => [...part][0]).join('').toUpperCase()
const stamp = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit' })

function notify(text, type = 'info') {
  notice.value = { text, type }
  clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => { notice.value = null }, 5000)
}

async function request(event, ...args) {
  if (!socket.connected) throw new Error('Kết nối bị gián đoạn. Hãy thử lại.')
  let response
  try {
    response = await socket.timeout(5000).emitWithAck(event, ...args)
  } catch {
    throw new Error('Máy chủ phản hồi quá chậm. Hãy thử lại.')
  }
  if (response.error) throw new Error(response.error)
  return response
}

const {
  state, callerName, local, remote, microphone, camera, remoteCamera, remoteMicrophone,
  start, accept, end, toggle,
} = useCall(socket, request, iceServers, notify)
const inCall = computed(() => state.value === 'connecting' || state.value === 'active')
const statusText = computed(() => ({
  idle: 'Sẵn sàng',
  starting: 'Đang gửi lời mời',
  incoming: 'Cuộc gọi đến',
  outgoing: 'Đang đổ chuông',
  connecting: 'Đang kết nối video',
  active: 'Đang gọi video',
})[state.value])

async function join() {
  const id = socket.id
  connectionError.value = ''
  try {
    const snapshot = await request('room:join', { roomId, name: name.value })
    if (id !== socket.id) return
    myId.value = id
    members.value = snapshot.members
    messages.value = snapshot.messages
    iceServers.value = snapshot.iceServers
    ready.value = true
    await scrollToLatest()
  } catch (error) {
    if (id === socket.id) connectionError.value = error.message
  }
}
function retry() {
  if (socket.connected) void join()
  else socket.connect()
}

socket.on('connect', join)
socket.on('connect_error', () => { connectionError.value = 'Không thể kết nối máy chủ.' })
socket.on('disconnect', () => {
  ready.value = false
  members.value = []
})
socket.on('room:members', people => { members.value = people })
socket.on('chat:message', message => {
  const log = chatLog.value
  const nearBottom = !log || log.scrollHeight - log.scrollTop - log.clientHeight < 72
  if (messages.value.some(item => item.id === message.id)) return
  messages.value = [...messages.value.slice(-99), message]
  if (nearBottom || message.senderId === myId.value) void scrollToLatest()
  else hasUnread.value = true
})

async function scrollToLatest() {
  hasUnread.value = false
  await nextTick()
  const log = chatLog.value
  if (log) log.scrollTop = log.scrollHeight
}

async function send() {
  const text = draft.value.trim()
  if (!text || !ready.value || sending.value) return
  sending.value = true
  try {
    await request('chat:send', { id: crypto.randomUUID(), text })
    if (draft.value.trim() === text) draft.value = ''
  } catch (error) {
    notify(error.message, 'error')
  } finally {
    sending.value = false
    composer.value?.focus()
  }
}

function composerKey(event) {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return
  event.preventDefault()
  void send()
}

async function copyLink() {
  try {
    await navigator.clipboard.writeText(url.href)
    copied.value = true
    notify('Đã sao chép link mời.')
    clearTimeout(copiedTimer)
    copiedTimer = setTimeout(() => { copied.value = false }, 2400)
  } catch {
    displayLink.value = true
  }
}

function editName() {
  draftName.value = name.value
  displayProfile.value = true
}
async function saveName() {
  const newName = draftName.value.trim()
  if (!newName) return
  try {
    if (ready.value) await request('room:name', newName)
    name.value = newName
    localStorage.setItem('icv.name', newName)
    displayProfile.value = false
  } catch (error) {
    notify(error.message, 'error')
  }
}

watch([localVideo, local], ([element, stream]) => { if (element) element.srcObject = stream })
watch([remoteVideo, remote], ([element, stream]) => { if (element) element.srcObject = stream })
watch(state, async current => {
  const previous = lastCallState
  lastCallState = current
  await nextTick()
  if (state.value !== current) return
  if (current === 'incoming') acceptingButton.value?.$el.focus()
  if (current === 'idle' && previous && !['idle', 'starting'].includes(previous)) callButton.value?.$el.focus()
})

onMounted(() => {
  if (originalRoom && originalRoom !== roomId) notify('Link cũ không hợp lệ. Đã mở phòng mới.')
  socket.connect()
})
onUnmounted(() => {
  end()
  socket.disconnect()
  clearTimeout(noticeTimer)
  clearTimeout(copiedTimer)
})
</script>

<template>
  <NConfigProvider :theme-overrides="theme">
    <a class="skip" href="#video-room" @click.prevent="$refs.stageHeading.focus()">Đến phòng gọi</a>
    <header class="topbar">
      <a class="brand" :href="url.href" aria-label="ICV, trang phòng hiện tại">
        <span class="brand-icon"><AudioLines :size="23" :stroke-width="2.2" aria-hidden="true" /></span>
        <span>icv<span class="brand-dot">.</span></span>
      </a>
      <span class="top-label">Instant Chat &amp; Video</span>
      <div class="top-actions">
        <span class="network" role="status"><i :class="{ online: ready }"></i>{{ connectionStatus }}</span>
        <NButton class="profile" quaternary @click="editName" aria-label="Đổi tên hiển thị">
          <NAvatar round :size="32" class="self-avatar">{{ initials(name) }}</NAvatar>
          <span>{{ name }}</span>
        </NButton>
      </div>
    </header>

    <main class="workspace">
      <div class="room-heading">
        <div>
          <p class="room-kicker"><Link2 :size="15" aria-hidden="true" /> PHÒNG QUA LINK</p>
          <h1>Phòng trò chuyện<span>.</span></h1>
          <p class="room-code">Mã phòng <strong>{{ roomCode }}</strong></p>
        </div>
        <NButton class="invite" secondary @click="copyLink">
          <template #icon><Check v-if="copied" :size="17" /><Link2 v-else :size="17" /></template>
          {{ copied ? 'Đã sao chép' : 'Sao chép link mời' }}
        </NButton>
      </div>

      <p v-if="connectionError" class="connection-error" role="alert">
        {{ connectionError }} <NButton text @click="retry">Thử lại</NButton>
      </p>

      <div class="room-grid">
        <section id="video-room" class="video-room" aria-labelledby="video-title">
          <div class="panel-header video-header">
            <h2 id="video-title" ref="stageHeading" tabindex="-1"><Video :size="20" aria-hidden="true" /> Cuộc gọi video</h2>
            <span class="call-state" :class="{ live: state === 'active' }" role="status"><i></i>{{ statusText }}</span>
          </div>

          <div class="stage">
            <template v-if="inCall">
              <video ref="remoteVideo" class="remote-video" autoplay playsinline :class="{ 'camera-hidden': !remoteCamera }" :aria-label="'Video của ' + (peer?.name || 'người tham gia')"></video>
              <div v-if="!remote || !remoteCamera" class="video-placeholder">
                <NAvatar round :size="72" class="peer-avatar">{{ initials(peer?.name || 'Khách') }}</NAvatar>
                <span>{{ !remoteCamera ? 'Camera đang tắt' : 'Đang kết nối video…' }}</span>
              </div>
              <div v-if="local" class="local-preview" :class="{ 'camera-off': !camera }">
                <video ref="localVideo" muted autoplay playsinline aria-label="Video của bạn"></video>
                <VideoOff v-if="!camera" :size="25" aria-label="Camera đang tắt" />
                <span>Bạn</span>
              </div>
              <span v-if="remote" class="remote-name">{{ peer?.name }} <MicOff v-if="!remoteMicrophone" :size="15" aria-label="Mic đang tắt" /></span>
            </template>
            <div v-else class="stage-content">
              <div class="stage-mark" aria-hidden="true"><Video :size="29" :stroke-width="1.65" /></div>
              <template v-if="state === 'incoming'">
                <h3>{{ callerName }} đang gọi</h3>
                <p>Chấp nhận để bật camera và mic.</p>
                <div class="incoming-actions">
                  <NButton class="on-dark" secondary @click="end">Từ chối</NButton>
                  <NButton ref="acceptingButton" class="stage-action" @click="accept">Chấp nhận <Video :size="17" /></NButton>
                </div>
              </template>
              <template v-else-if="state === 'outgoing' || state === 'starting'">
                <h3>Đang gọi {{ peer?.name }}</h3>
                <p>Đang chờ người bên kia trả lời.</p>
                <NButton v-if="state === 'outgoing'" class="on-dark" secondary @click="end"><PhoneOff :size="17" /> Hủy cuộc gọi</NButton>
              </template>
              <template v-else>
                <h3>{{ peer ? 'Sẵn sàng gọi video' : 'Chờ người tham gia' }}</h3>
                <p>{{ peer ? 'Camera và mic sẽ bật khi cuộc gọi được chấp nhận.' : 'Gửi link mời để trò chuyện hoặc gọi video cùng nhau.' }}</p>
                <NButton ref="callButton" class="stage-action" @click="peer ? start() : copyLink()">
                  {{ peer ? 'Bắt đầu gọi' : 'Mời bạn tham gia' }} <ArrowRight :size="18" />
                </NButton>
              </template>
            </div>
          </div>

          <div v-if="inCall" class="call-controls">
            <NButton circle secondary :disabled="!local" :aria-label="microphone ? 'Tắt mic' : 'Bật mic'" @click="toggle('audio')"><Mic v-if="microphone" :size="20" /><MicOff v-else :size="20" /></NButton>
            <NButton circle secondary :disabled="!local" :aria-label="camera ? 'Tắt camera' : 'Bật camera'" @click="toggle('video')"><Video v-if="camera" :size="20" /><VideoOff v-else :size="20" /></NButton>
            <NButton type="error" @click="end"><PhoneOff :size="18" /> Kết thúc</NButton>
          </div>
          <div v-else class="participants">
            <span class="participant-label"><Users :size="18" aria-hidden="true" /> {{ members.length }}/2 người</span>
            <span class="person">
              <NAvatar round :size="26" class="self-avatar">{{ initials(name) }}</NAvatar>
              <span>{{ name }} <small>(bạn)</small></span>
            </span>
            <span v-if="peer" class="person">
              <NAvatar round :size="26" class="peer-avatar">{{ initials(peer.name) }}</NAvatar><span>{{ peer.name }}</span>
            </span>
          </div>
        </section>

        <section class="chat-room" aria-labelledby="chat-title">
          <div class="panel-header chat-header">
            <h2 id="chat-title"><MessageSquare :size="19" aria-hidden="true" /> Tin nhắn</h2>
            <span class="chat-count">{{ messages.length }}</span>
          </div>
          <div ref="chatLog" class="chat-log" role="log" aria-labelledby="chat-title" tabindex="0" @scroll.passive="hasUnread && chatLog.scrollHeight - chatLog.scrollTop - chatLog.clientHeight < 72 && (hasUnread = false)">
            <div v-if="!messages.length" class="chat-empty">
              <span class="chat-mark"><MessageSquare :size="22" :stroke-width="1.65" aria-hidden="true" /></span>
              <h3>Chưa có tin nhắn</h3>
              <p>Gửi lời chào để bắt đầu.</p>
            </div>
            <ol v-else class="message-list">
              <li v-for="message in messages" :key="message.id" class="message" :class="{ own: message.senderId === myId }">
                <div class="message-meta">
                  <strong>{{ message.senderId === myId ? 'Bạn' : message.name }}</strong><time :datetime="new Date(message.time).toISOString()">{{ stamp.format(message.time) }}</time>
                </div>
                <p>{{ message.text }}</p>
              </li>
            </ol>
          </div>
          <div v-if="hasUnread" class="unread"><NButton size="small" secondary @click="scrollToLatest"><ArrowDown :size="15" /> Tin nhắn mới</NButton></div>
          <form class="composer" @submit.prevent="send">
            <NInput ref="composer" v-model:value="draft" type="textarea" :autosize="{ minRows: 1, maxRows: 3 }" :maxlength="2000" placeholder="Nhập tin nhắn…" :input-props="{ 'aria-label': 'Nhập tin nhắn' }" @keydown="composerKey" />
            <NButton type="primary" attr-type="submit" class="send" :disabled="!ready || !draft.trim()" :loading="sending" aria-label="Gửi tin nhắn">
              <Send :size="18" aria-hidden="true" />
            </NButton>
          </form>
        </section>
      </div>
    </main>

    <div class="notice-slot" role="status">
      <p v-if="notice" class="notice" :class="notice.type">{{ notice.text }}</p>
    </div>

    <NModal v-model:show="displayProfile" preset="card" title="Tên hiển thị" class="dialog" @after-enter="profileInput?.focus()">
      <form class="dialog-form" @submit.prevent="saveName">
        <NInput ref="profileInput" v-model:value="draftName" maxlength="32" :input-props="{ 'aria-label': 'Tên hiển thị', autocomplete: 'nickname' }" />
        <NButton type="primary" attr-type="submit" :disabled="!draftName.trim()">Lưu tên</NButton>
      </form>
    </NModal>
    <NModal v-model:show="displayLink" preset="card" title="Link mời vào phòng" class="dialog">
      <NInput :value="url.href" readonly :input-props="{ 'aria-label': 'Link mời', onFocus: event => event.target.select() }">
        <template #prefix><Copy :size="15" aria-hidden="true" /></template>
      </NInput>
    </NModal>
  </NConfigProvider>
</template>
