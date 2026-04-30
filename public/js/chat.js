/**
 * SocketChat — Client-side Socket.IO logic
 * Drop this in /public/js/chat.js
 * Load socket.io from: /socket.io/socket.io.js  (served by server automatically)
 */

const socket = io('http://localhost:3001');

// ─── State 
let currentRoom = 'general';
let username = '';
let typingTimer = null;
const TYPING_DEBOUNCE = 500; // ms

// ─── Connection events 
socket.on('connect', () => {
  console.log('[socket] connected:', socket.id);
  updateConnectionStatus(true);

  // Re-join on reconnect
  if (username) joinRoom(currentRoom);
});

socket.on('disconnect', () => {
  console.log('[socket] disconnected');
  updateConnectionStatus(false);
});

socket.on('connect_error', (err) => {
  console.error('[socket] connection error:', err.message);
  updateConnectionStatus(false);
});

// ─── Join 
function joinChat(name) {
  username = name.trim();
  if (!username) return;

  socket.emit('user:join', {
    username,
    room: currentRoom,
    avatar: username.slice(0, 2).toUpperCase()
  });
}

function joinRoom(room) {
  currentRoom = room;
  socket.emit('room:join', { room });
  clearMessages();
}

// ─── Messages 
function sendMessage(text) {
  if (!text?.trim()) return;
  socket.emit('message:send', { text, room: currentRoom });
  stopTyping(); // clear typing on send
}

socket.on('message:new', (msg) => {
  appendMessage(msg, msg.username === username ? 'self' : 'other');
});

socket.on('message:history', (messages) => {
  clearMessages();
  messages.forEach(msg =>
    appendMessage(msg, msg.username === username ? 'self' : 'other')
  );
});

socket.on('system:message', ({ text, timestamp }) => {
  appendSystemMessage(text);
});

// ─── Typing indicator ─────────────────────────────────────────────────────────
function startTyping() {
  socket.emit('typing:start', { room: currentRoom });
  clearTimeout(typingTimer);
  typingTimer = setTimeout(stopTyping, 3000); // auto-stop after 3s
}

function stopTyping() {
  clearTimeout(typingTimer);
  socket.emit('typing:stop', { room: currentRoom });
}

socket.on('typing:update', ({ users }) => {
  const others = users.filter(u => u !== username);
  updateTypingIndicator(others);
});

// ─── Room users ───────────────────────────────────────────────────────────────
socket.on('room:users', ({ users, count }) => {
  updateUserList(users, count);
});

// ─── DOM Helpers ──────────────────────────────────────────────────────────────
function appendMessage({ username: name, avatar, text, timestamp }, type) {
  const list = document.getElementById('msgList');
  const time = new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const el = document.createElement('div');
  el.className = `msg ${type}`;
  el.innerHTML = `
    <div class="msg-avatar av-${avatar.slice(0,1).toLowerCase()}">${avatar}</div>
    <div class="msg-body">
      <div class="msg-meta">
        <span class="msg-name">${escHtml(name)}</span>
        <span>${time}</span>
      </div>
      <div class="msg-bubble ${type}">${escHtml(text)}</div>
    </div>`;
  list.appendChild(el);
  list.scrollTop = list.scrollHeight;
}

function appendSystemMessage(text) {
  const list = document.getElementById('msgList');
  const el = document.createElement('div');
  el.className = 'system-msg';
  el.textContent = text;
  list.appendChild(el);
  list.scrollTop = list.scrollHeight;
}

function clearMessages() {
  document.getElementById('msgList').innerHTML = '';
}

function updateTypingIndicator(users) {
  const el = document.getElementById('typingText');
  if (!el) return;
  if (users.length === 0) {
    el.textContent = '';
  } else if (users.length === 1) {
    el.textContent = `${users[0]} is typing...`;
  } else {
    el.textContent = `${users.slice(0, -1).join(', ')} and ${users.at(-1)} are typing...`;
  }
}

function updateConnectionStatus(connected) {
  const pill = document.getElementById('statusPill');
  if (pill) {
    pill.textContent = connected ? 'connected' : 'disconnected';
    pill.style.color = connected ? '#4ade80' : '#f87171';
  }
}

function updateUserList(users, count) {
  const el = document.getElementById('onlineCount');
  if (el) el.textContent = `${count} online`;
}

function escHtml(str) {
  return str.replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
}

// ─── Input wiring (attach to your input element) ──────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  const input = document.getElementById('msgInput');
  const sendBtn = document.getElementById('sendBtn');

  if (input) {
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendMessage(input.value);
        input.value = '';
      } else {
        startTyping();
      }
    });
  }

  if (sendBtn) {
    sendBtn.addEventListener('click', () => {
      sendMessage(input?.value || '');
      if (input) input.value = '';
    });
  }

  // Room switching buttons
  document.querySelectorAll('[data-room]').forEach(btn => {
    btn.addEventListener('click', () => joinRoom(btn.dataset.room));
  });
});
