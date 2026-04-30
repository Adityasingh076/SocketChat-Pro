const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const Database = require('better-sqlite3');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*', methods: ['GET', 'POST'] }
});

// ─── SQLite Setup ─────────────────────────────────────────────────────────────
const db = new Database('chat.db');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    avatar TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS rooms (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT UNIQUE NOT NULL,
    description TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    room TEXT NOT NULL,
    username TEXT NOT NULL,
    avatar TEXT,
    text TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
`);

// Seed rooms
const seedRoom = db.prepare(`INSERT OR IGNORE INTO rooms (name, description) VALUES (?, ?)`);
[
  ['general',     'General chat for everyone'],
  ['engineering', 'Tech talk and code discussions'],
  ['design',      'UI, UX and creative work'],
  ['devops',      'Infra, CI/CD and deployments'],
].forEach(r => seedRoom.run(...r));

// Seed dummy users
const seedUser = db.prepare(`INSERT OR IGNORE INTO users (username, avatar) VALUES (?, ?)`);
[
  ['Sara R.', 'SR'], ['Tom K.', 'TK'],
  ['Maya L.', 'ML'], ['Jay R.', 'JR'], ['Nina P.', 'NP'],
].forEach(u => seedUser.run(...u));

// Seed dummy messages
const msgCount = db.prepare(`SELECT COUNT(*) as cnt FROM messages`).get();
if (msgCount.cnt === 0) {
  const ins = db.prepare(`INSERT INTO messages (room, username, avatar, text) VALUES (?, ?, ?, ?)`);
  const seed = db.transaction(msgs => { for (const m of msgs) ins.run(...m); });
  seed([
    ['general',     'Sara R.',  'SR', 'Hey team! Socket.IO integration is live on port 3001 🎉'],
    ['general',     'Tom K.',   'TK', 'Nice! Did you handle the disconnect event for cleanup?'],
    ['general',     'Sara R.',  'SR', 'Yes — socket.on("disconnect") clears the user from activeUsers.'],
    ['general',     'Maya L.',  'ML', 'What about typing indicators? Should we debounce it?'],
    ['general',     'Tom K.',   'TK', '500ms debounce on the client side works great.'],
    ['general',     'Jay R.',   'JR', 'We now have SQLite for persistent storage — no more memory resets!'],
    ['general',     'Nina P.',  'NP', 'Great work everyone. Chat history survives server restarts now 🙌'],
    ['engineering', 'Tom K.',   'TK', 'Anyone looked at the memory leak in the event emitter?'],
    ['engineering', 'Maya L.',  'ML', 'Fixed — we were not removing listeners on disconnect.'],
    ['engineering', 'Jay R.',   'JR', 'Should we namespace the socket rooms for better isolation?'],
    ['engineering', 'Tom K.',   'TK', 'Good idea. /chat and /admin namespaces would be cleaner.'],
    ['design',      'Nina P.',  'NP', 'Figma mockups for the new chat UI are ready for review.'],
    ['design',      'Sara R.',  'SR', 'Looks great! Love the dark theme 🖤'],
    ['devops',      'Jay R.',   'JR', 'CI pipeline is green. Deploying to staging now.'],
    ['devops',      'Tom K.',   'TK', 'Make sure port 3001 is open on the firewall.'],
  ]);
}

// ─── Prepared statements
const getMessages = db.prepare(`SELECT * FROM messages WHERE room = ? ORDER BY created_at ASC LIMIT 50`);
const insertMsg   = db.prepare(`INSERT INTO messages (room, username, avatar, text) VALUES (?, ?, ?, ?)`);
const insertUser  = db.prepare(`INSERT OR IGNORE INTO users (username, avatar) VALUES (?, ?)`);

// ─── Serve frontend
app.use(express.static(path.join(__dirname, 'public')));
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

// ─── REST API ─────────────────────────────────────────────────────────────────
app.get('/api/stats', (req, res) => {
  res.json({
    totalOnline: activeUsers.size,
    totalMessages: db.prepare(`SELECT COUNT(*) as c FROM messages`).get().c,
    totalUsers: db.prepare(`SELECT COUNT(*) as c FROM users`).get().c,
    rooms: db.prepare(`SELECT room, COUNT(*) as count FROM messages GROUP BY room`).all()
  });
});

app.get('/api/messages/:room', (req, res) => {
  res.json(getMessages.all(req.params.room));
});

// ─── In-memory active state ───────────────────────────────────────────────────
const activeUsers = new Map();
const typingUsers = new Map();

function broadcastRoomUsers(room) {
  const users = [...activeUsers.values()].filter(u => u.room === room);
  io.to(room).emit('room:users', { room, users, count: users.length });
}

// ─── Socket.IO ────────────────────────────────────────────────────────────────
io.on('connection', (socket) => {
  console.log(`[+] Connected: ${socket.id}`);

  socket.on('user:join', ({ username, room = 'general' }) => {
    const avatar = username.slice(0, 2).toUpperCase();
    insertUser.run(username, avatar);

    const prev = activeUsers.get(socket.id);
    if (prev) { socket.leave(prev.room); broadcastRoomUsers(prev.room); }

    activeUsers.set(socket.id, { username, room, avatar });
    socket.join(room);

    socket.emit('message:history', getMessages.all(room));
    io.to(room).emit('system:message', { text: `${username} joined #${room}`, timestamp: Date.now() });
    broadcastRoomUsers(room);
  });

  socket.on('message:send', ({ text, room }) => {
    const user = activeUsers.get(socket.id);
    if (!user || !text?.trim()) return;
    const result = insertMsg.run(room, user.username, user.avatar, text.trim());
    io.to(room).emit('message:new', {
      id: result.lastInsertRowid, room,
      username: user.username, avatar: user.avatar,
      text: text.trim(), created_at: new Date().toISOString()
    });
  });

  socket.on('typing:start', ({ room }) => {
    const user = activeUsers.get(socket.id);
    if (!user) return;
    const set = typingUsers.get(room) || new Set();
    set.add(user.username); typingUsers.set(room, set);
    socket.to(room).emit('typing:update', { room, users: [...set] });
  });

  socket.on('typing:stop', ({ room }) => {
    const user = activeUsers.get(socket.id);
    if (!user) return;
    const set = typingUsers.get(room) || new Set();
    set.delete(user.username); typingUsers.set(room, set);
    socket.to(room).emit('typing:update', { room, users: [...set] });
  });

  socket.on('room:join', ({ room }) => {
    const user = activeUsers.get(socket.id);
    if (!user) return;
    socket.leave(user.room); broadcastRoomUsers(user.room);
    const t = typingUsers.get(user.room); if (t) t.delete(user.username);
    user.room = room; activeUsers.set(socket.id, user);
    socket.join(room);
    socket.emit('message:history', getMessages.all(room));
    io.to(room).emit('system:message', { text: `${user.username} joined #${room}`, timestamp: Date.now() });
    broadcastRoomUsers(room);
  });

  socket.on('disconnect', () => {
    const user = activeUsers.get(socket.id);
    if (user) {
      const t = typingUsers.get(user.room); if (t) t.delete(user.username);
      socket.to(user.room).emit('typing:update', { room: user.room, users: [...(typingUsers.get(user.room) || [])] });
      io.to(user.room).emit('system:message', { text: `${user.username} left`, timestamp: Date.now() });
      activeUsers.delete(socket.id);
      broadcastRoomUsers(user.room);
      console.log(`[-] ${user.username} disconnected`);
    }
  });
});

// ─── Start ────────────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3001;
server.listen(PORT, () => {
  console.log(`\n  SocketChat + SQLite running`);
  console.log(`  Local:  http://localhost:${PORT}`);
  console.log(`  DB:     chat.db\n`);
});