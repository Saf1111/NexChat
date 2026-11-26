import 'dotenv/config';
import http from 'node:http';
import { randomInt, randomUUID, createHmac, timingSafeEqual } from 'node:crypto';
import nodemailer from 'nodemailer';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { Server } from 'socket.io';

const { JWT_SECRET, MONGO_URI = 'mongodb://localhost:27017/nexchat', PORT = 4000 } = process.env;
if (!JWT_SECRET || JWT_SECRET.length < 32) throw new Error('JWT_SECRET must have at least 32 characters');

/* ---------- Models ---------- */
const userSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 60 },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  passwordHash: { type: String, required: true },
  // Older users without this property stay verified; new registrations must verify.
  emailVerified: { type: Boolean, default: false },
  verificationCodeHash: { type: String, select: false },
  verificationExpiresAt: { type: Date, select: false },
  verificationNextSendAt: { type: Date, select: false },
  verificationAttempts: { type: Number, default: 0, select: false },
}, { timestamps: true });

const messageSchema = new mongoose.Schema({
  sender: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  recipient: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  text: { type: String, required: true, maxlength: 2000 },
}, { timestamps: true });
// One index per direction of a conversation (history lookups and "last message" lookups).
messageSchema.index({ sender: 1, recipient: 1, createdAt: -1 });
messageSchema.index({ recipient: 1, createdAt: -1 });

const User = mongoose.model('User', userSchema);
const Message = mongoose.model('Message', messageSchema);


/* ---------- LifeSync: Shared Plans ---------- */
const lifePlanSchema = new mongoose.Schema({
  title: {
    type: String,
    required: true,
    trim: true,
    maxlength: 120,
  },
  description: {
    type: String,
    default: '',
    maxlength: 1000,
  },
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
  sharedWith: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
  dueAt: {
    type: Date,
    required: true,
  },
  status: {
    type: String,
    enum: ['pending', 'accepted', 'declined', 'completed', 'cancelled'],
    default: 'pending',
  },
  reminderSentAt: {
    type: Date,
    default: null,
  },
  reminderCreatorSentAt: { type: Date, default: null },
  reminderPeerSentAt: { type: Date, default: null },
}, { timestamps: true });

lifePlanSchema.index({ createdBy: 1, dueAt: 1 });
lifePlanSchema.index({ sharedWith: 1, dueAt: 1 });
lifePlanSchema.index({ status: 1, dueAt: 1 });

const LifePlan = mongoose.model('LifePlan', lifePlanSchema);


/* ---------- Helpers ---------- */
const isVerified = u => u.emailVerified !== false;
const otpDigest = (email, code) =>
  createHmac('sha256', JWT_SECRET).update(`${email}:${code}`).digest('hex');

const mailTransport = nodemailer.createTransport({
  host: process.env.SMTP_HOST || 'smtp.hostinger.com',
  port: Number(process.env.SMTP_PORT || 465),
  secure: true,
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASSWORD,
  },
});

const sendCode = async (email, code) => {
  if (!process.env.SMTP_USER || !process.env.SMTP_PASSWORD) {
    throw new Error('SMTP credentials are missing');
  }

  await mailTransport.sendMail({
    from: `"NexChat" <${process.env.SMTP_USER}>`,
    to: email,
    subject: 'Your NexChat verification code',
    text: `Your NexChat verification code is ${code}. It expires in 5 minutes. If you did not request this, ignore this message.`,
  });
};

const newCode = () => String(randomInt(0, 1_000_000)).padStart(6, '0');
const publicUser = u => ({ id: String(u._id), name: u.name, email: u.email });
const issueToken = u => jwt.sign({ sub: String(u._id) }, JWT_SECRET, { expiresIn: '12h' });
const looksLikeId = value => mongoose.isValidObjectId(value);
const getToken = req => (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
const serializeMessage = m => ({
  id: String(m._id), sender: String(m.sender), recipient: String(m.recipient), text: m.text, createdAt: m.createdAt,
});
// Express 4 does not catch rejected promises from async handlers; this forwards them to the error middleware.
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

/* ---------- HTTP API ---------- */
const app = express();
app.disable('x-powered-by');
// The app runs behind Nginx. Without this every visitor appears to have Nginx's IP,
// so the login rate limiter would be shared by all users.
app.set('trust proxy', 1);
app.use(helmet());
app.use(cors({ origin: process.env.CORS_ORIGIN || false }));
app.use(express.json({ limit: '20kb' }));

app.get('/api/health', (_req, res) => {
  const healthy = mongoose.connection.readyState === 1;
  res.status(healthy ? 200 : 503).json({ status: healthy ? 'ok' : 'degraded' });
});

const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false });
app.use('/api/auth', authLimiter);

app.post('/api/auth/register', wrap(async (req, res) => {
  const name = String(req.body?.name || '').trim();
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  if (name.length < 2 || name.length > 60 || !/^\S+@\S+\.\S+$/.test(email) || email.length > 254 || password.length < 10 || password.length > 128)
    return res.status(400).json({ error: 'Enter a name, a valid email and a password of at least 10 characters.' });
  const code = newCode();
  const now = Date.now();
  let user;
  try {
    user = await User.create({
      name, email, passwordHash: await bcrypt.hash(password, 12), emailVerified: false,
      verificationCodeHash: otpDigest(email, code),
      verificationExpiresAt: new Date(now + 5 * 60_000),
      verificationNextSendAt: new Date(now + 60_000), verificationAttempts: 0,
    });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ error: 'This email is already registered. Sign in, or verify the pending account.' });
    throw error;
  }
  try {
    await sendCode(email, code);
  } catch (error) {
    console.error('SES registration email failed:', error.name);
    // Prevent a failed sender from permanently reserving an unverified address.
    await User.deleteOne({ _id: user._id, emailVerified: false });
    return res.status(503).json({ error: 'Verification email could not be sent. Try again shortly.' });
  }
  res.status(201).json({ verificationRequired: true, email, message: 'Check your email for the six-digit code.' });
}));

app.post('/api/auth/verify-email', wrap(async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const code = String(req.body?.code || '').trim();
  if (!/^\d{6}$/.test(code) || email.length > 254) return res.status(400).json({ error: 'Enter a valid six-digit code.' });
  const user = await User.findOne({ email, emailVerified: false })
    .select('+verificationCodeHash +verificationExpiresAt +verificationAttempts');
  if (!user || !user.verificationCodeHash) return res.status(400).json({ error: 'Invalid or expired verification code.' });
  if (user.verificationAttempts >= 5 || !user.verificationExpiresAt || user.verificationExpiresAt.getTime() < Date.now())
    return res.status(400).json({ error: 'Code expired or too many attempts. Request a new code.' });
  const expected = Buffer.from(user.verificationCodeHash, 'hex');
  const supplied = Buffer.from(otpDigest(email, code), 'hex');
  if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) {
    await User.updateOne({ _id: user._id, emailVerified: false }, { $inc: { verificationAttempts: 1 } });
    return res.status(400).json({ error: 'Invalid or expired verification code.' });
  }
  const updated = await User.findOneAndUpdate(
    { _id: user._id, emailVerified: false, verificationCodeHash: user.verificationCodeHash },
    { $set: { emailVerified: true }, $unset: { verificationCodeHash: '', verificationExpiresAt: '', verificationNextSendAt: '', verificationAttempts: '' } },
    { new: true },
  );
  if (!updated) return res.status(409).json({ error: 'Code already used. Try signing in.' });
  io.emit('user:new');
  res.json({ user: publicUser(updated), token: issueToken(updated) });
}));

app.post('/api/auth/resend-otp', wrap(async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(email) || email.length > 254) return res.status(400).json({ error: 'Enter a valid email.' });
  const now = Date.now();
  const code = newCode();
  const user = await User.findOneAndUpdate(
    { email, emailVerified: false, $or: [{ verificationNextSendAt: { $lte: new Date(now) } }, { verificationNextSendAt: { $exists: false } }] },
    { $set: { verificationCodeHash: otpDigest(email, code), verificationExpiresAt: new Date(now + 5 * 60_000), verificationNextSendAt: new Date(now + 60_000), verificationAttempts: 0 } },
    { new: true },
  );
  if (user) {
    try { await sendCode(email, code); }
    catch (error) { console.error('SES resend failed:', error.name); return res.status(503).json({ error: 'Email delivery failed. Please retry later.' }); }
  }
  // Generic response avoids revealing whether an address is registered.
  res.json({ message: 'If verification is pending and resend is available, a new code has been sent.' });
}));

app.post('/api/auth/login', wrap(async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const user = await User.findOne({ email });
  if (!user || !(await bcrypt.compare(password, user.passwordHash)))
    return res.status(401).json({ error: 'Incorrect email or password.' });
  if (!isVerified(user)) return res.status(403).json({ error: 'Please verify your email first.', verificationRequired: true });
  res.json({ user: publicUser(user), token: issueToken(user) });
}));

const authenticate = (req, res, next) => {
  try { req.userId = jwt.verify(getToken(req), JWT_SECRET).sub; next(); }
  catch { res.status(401).json({ error: 'Login required' }); }
};

app.get('/api/me', authenticate, wrap(async (req, res) => {
  const u = await User.findById(req.userId);
  if (!u || !isVerified(u)) return res.status(401).json({ error: 'Account not verified' });
  res.json({ user: publicUser(u) });
}));

// People list, each with the most recent message exchanged with the signed-in user.
app.get('/api/users', authenticate, wrap(async (req, res) => {
  const me = new mongoose.Types.ObjectId(req.userId);
  const [users, lasts] = await Promise.all([
    User.find({ _id: { $ne: me }, emailVerified: { $ne: false } }).sort({ name: 1 }).limit(200).lean(),
    Message.aggregate([
      { $match: { $or: [{ sender: me }, { recipient: me }] } },
      { $sort: { createdAt: -1 } },
      {
        $group: {
          _id: { $cond: [{ $eq: ['$sender', me] }, '$recipient', '$sender'] },
          text: { $first: '$text' },
          createdAt: { $first: '$createdAt' },
          sender: { $first: '$sender' },
        },
      },
    ]),
  ]);
  const lastByPeer = new Map(lasts.map(l => [String(l._id), l]));
  res.json({
    users: users.map(u => {
      const last = lastByPeer.get(String(u._id));
      return {
        ...publicUser(u),
        lastMessage: last ? { text: last.text, createdAt: last.createdAt, mine: String(last.sender) === req.userId } : null,
      };
    }),
  });
}));

app.get('/api/messages/:peerId', authenticate, wrap(async (req, res) => {
  const peerId = req.params.peerId;
  if (!looksLikeId(peerId)) return res.status(400).json({ error: 'Invalid user' });
  const messages = await Message.find({
    $or: [{ sender: req.userId, recipient: peerId }, { sender: peerId, recipient: req.userId }],
  }).sort({ createdAt: -1 }).limit(100).lean();
  res.json({ messages: messages.reverse().map(serializeMessage) });
}));


/* ---------- LifeSync REST API ---------- */
const serializePlan = p => ({
  id: String(p._id),
  title: p.title,
  description: p.description,
  createdBy: String(p.createdBy),
  sharedWith: String(p.sharedWith),
  dueAt: p.dueAt,
  status: p.status,
  createdAt: p.createdAt,
  updatedAt: p.updatedAt,
});

app.post('/api/plans', authenticate, wrap(async (req, res) => {
  const title = typeof req.body?.title === 'string'
    ? req.body.title.trim() : '';
  const description = typeof req.body?.description === 'string'
    ? req.body.description.trim() : '';
  const peerId = String(req.body?.sharedWith || '');
  const dueAt = new Date(req.body?.dueAt);

  if (!title || title.length > 120 || description.length > 1000) {
    return res.status(400).json({ error: 'Invalid plan title or description.' });
  }

  if (!looksLikeId(peerId) || peerId === req.userId) {
    return res.status(400).json({ error: 'Choose another valid user.' });
  }

  if (!Number.isFinite(dueAt.getTime()) ||
      dueAt.getTime() <= Date.now() ||
      dueAt.getTime() > Date.now() + 365 * 24 * 60 * 60 * 1000) {
    return res.status(400).json({
      error: 'Choose a future date within the next 365 days.',
    });
  }

  const [creator, peer] = await Promise.all([
    User.exists({ _id: req.userId, emailVerified: { $ne: false } }),
    User.exists({ _id: peerId, emailVerified: { $ne: false } }),
  ]);

  if (!creator) return res.status(401).json({ error: 'Account unavailable.' });
  if (!peer) return res.status(404).json({ error: 'User not found.' });

  const plan = await LifePlan.create({
    title,
    description,
    createdBy: req.userId,
    sharedWith: peerId,
    dueAt,
    status: 'pending',
  });

  io.to(`user:${plan.createdBy}`)
    .to(`user:${plan.sharedWith}`)
    .emit('plan:updated', { plan: serializePlan(plan), updatedBy: req.userId });
  res.status(201).json({ plan: serializePlan(plan) });
}));

app.get('/api/plans', authenticate, wrap(async (req, res) => {
  const plans = await LifePlan.find({
    $or: [
      { createdBy: req.userId },
      { sharedWith: req.userId },
    ],
  }).sort({ dueAt: 1 }).limit(200).lean();

  res.json({ plans: plans.map(serializePlan) });
}));

app.patch('/api/plans/:id/:action', authenticate, wrap(async (req, res) => {
  const { id, action } = req.params;

  if (!looksLikeId(id)) {
    return res.status(400).json({ error: 'Invalid plan ID.' });
  }

  if (!['accept', 'decline', 'complete'].includes(action)) {
    return res.status(404).json({ error: 'Unknown action.' });
  }

  let query;
  let nextStatus;

  if (action === 'accept' || action === 'decline') {
    query = {
      _id: id,
      sharedWith: req.userId,
      status: 'pending',
    };
    nextStatus = action === 'accept' ? 'accepted' : 'declined';
  } else {
    query = {
      _id: id,
      status: 'accepted',
      $or: [
        { createdBy: req.userId },
        { sharedWith: req.userId },
      ],
    };
    nextStatus = 'completed';
  }

  const plan = await LifePlan.findOneAndUpdate(
    query,
    { $set: { status: nextStatus } },
    { new: true, runValidators: true },
  );

  if (!plan) {
    return res.status(404).json({
      error: 'Plan not found, permission denied, or action unavailable.',
    });
  }

  io.to(`user:${plan.createdBy}`)
    .to(`user:${plan.sharedWith}`)
    .emit('plan:updated', { plan: serializePlan(plan), updatedBy: req.userId });
  res.json({ plan: serializePlan(plan) });
}));

/* ---------- Real-time (Socket.IO) ---------- */
const server = http.createServer(app);
const io = new Server(server, { path: '/socket.io', cors: { origin: process.env.CORS_ORIGIN || false } });

io.use(async (socket, next) => {
  try {
    const decoded = jwt.verify(socket.handshake.auth?.token, JWT_SECRET);
    const user = await User.findById(decoded.sub);
    if (!user || !isVerified(user)) throw new Error('User not found or unverified');
    socket.data.userId = String(user._id);
    next();
  } catch { next(new Error('Authentication failed')); }
});

// userId -> number of open sockets (a person can have several tabs open).
// In memory on purpose: it matches the single-replica limitation until the Redis adapter is added.
const onlineCount = new Map();


/* ---------- Secure WebRTC Call Sessions ---------- */
// In-memory state: intended for one backend replica only.
const activeCalls = new Map();
const userCallIds = new Map();

const finishCall = (call, reason = 'ended') => {
  if (!call || !activeCalls.has(call.id)) return;

  activeCalls.delete(call.id);
  clearTimeout(call.timer);

  if (userCallIds.get(call.callerId) === call.id)
    userCallIds.delete(call.callerId);

  if (userCallIds.get(call.calleeId) === call.id)
    userCallIds.delete(call.calleeId);

  io.to(call.callerSocket).emit('call:ended', {
    callId: call.id, reason,
  });

  if (call.calleeSocket) {
    io.to(call.calleeSocket).emit('call:ended', {
      callId: call.id, reason,
    });
  } else {
    io.to(`user:${call.calleeId}`).emit('call:ended', {
      callId: call.id, reason,
    });
  }
};

io.on('connection', socket => {
  const userId = socket.data.userId;
  socket.join(`user:${userId}`);

  const count = (onlineCount.get(userId) || 0) + 1;
  onlineCount.set(userId, count);
  if (count === 1) socket.broadcast.emit('presence', { userId, online: true });
  socket.emit('presence:init', { online: [...onlineCount.keys()] });

  // Allow at most 20 messages per 10 seconds per connection.
  let windowStart = Date.now();
  let sent = 0;
  const allowed = () => {
    const now = Date.now();
    if (now - windowStart > 10_000) { windowStart = now; sent = 0; }
    return ++sent <= 20;
  };

  socket.on('message:send', async (payload, ack) => {
    try {
      if (!allowed()) return ack?.({ error: 'You’re sending messages too quickly. Wait a moment.' });
      const peerId = String(payload?.recipient || '');
      const text = String(payload?.text || '').trim();
      if (!looksLikeId(peerId) || !text || text.length > 2000 || peerId === userId)
        return ack?.({ error: 'That message can’t be sent.' });
      if (!(await User.exists({ _id: peerId, emailVerified: { $ne: false } }))) return ack?.({ error: 'That person no longer exists.' });
      const saved = await Message.create({ sender: userId, recipient: peerId, text });
      const message = serializeMessage(saved);
      io.to(`user:${userId}`).to(`user:${peerId}`).emit('message:new', message);
      ack?.({ ok: true, message });
    } catch (error) {
      console.error(error);
      ack?.({ error: 'Message not sent. Please try again.' });
    }
  });



  // NexChat WebRTC call signaling
  socket.on('call:invite', async (payload, ack) => {
    try {
      const peerId = String(payload?.recipient || '');
      const type = payload?.type;

      if (!looksLikeId(peerId) || peerId === userId ||
          !['audio', 'video'].includes(type))
        return ack?.({ error: 'Invalid call request.' });

      if (userCallIds.has(userId))
        return ack?.({ error: 'You are already in a call.' });

      const peer = await User.exists({
        _id: peerId,
        emailVerified: { $ne: false },
      });

      if (!peer || !onlineCount.has(peerId))
        return ack?.({ error: 'User is offline or unavailable.' });

      if (userCallIds.has(userId) || userCallIds.has(peerId))
        return ack?.({ error: 'User is busy.' });

      if (!socket.connected)
        return ack?.({ error: 'Connection lost.' });

      const call = {
        id: randomUUID(),
        callerId: userId,
        calleeId: peerId,
        callerSocket: socket.id,
        calleeSocket: null,
        type,
        state: 'ringing',
        timer: null,
      };

      activeCalls.set(call.id, call);
      userCallIds.set(userId, call.id);
      userCallIds.set(peerId, call.id);

      call.timer = setTimeout(() => {
        if (call.state === 'ringing') finishCall(call, 'timeout');
      }, 30000);

      io.to(`user:${peerId}`).emit('call:incoming', {
        callId: call.id,
        caller: userId,
        type,
      });

      ack?.({ ok: true, callId: call.id });
    } catch {
      ack?.({ error: 'Could not start call.' });
    }
  });

  socket.on('call:accept', (payload, ack) => {
    const call = activeCalls.get(payload?.callId);

    if (!call || call.calleeId !== userId ||
        call.state !== 'ringing')
      return ack?.({ error: 'Call unavailable.' });

    call.calleeSocket = socket.id;
    call.state = 'active';
    clearTimeout(call.timer);

    // Stop the incoming-call popup on the callee's other tabs.
    socket.to(`user:${userId}`).emit('call:answered-elsewhere', {
      callId: call.id,
    });

    io.to(call.callerSocket).emit('call:accepted', {
      callId: call.id,
      from: userId,
    });

    ack?.({ ok: true });
  });

  socket.on('call:reject', (payload, ack) => {
    const call = activeCalls.get(payload?.callId);

    if (!call || call.calleeId !== userId ||
        call.state !== 'ringing')
      return ack?.({ error: 'Call unavailable.' });

    finishCall(call, 'rejected');
    ack?.({ ok: true });
  });

  socket.on('call:signal', (payload, ack) => {
    const call = activeCalls.get(payload?.callId);

    if (!call || call.state !== 'active')
      return ack?.({ error: 'No active call.' });

    const fromCaller =
      call.callerId === userId &&
      call.callerSocket === socket.id;

    const fromCallee =
      call.calleeId === userId &&
      call.calleeSocket === socket.id;

    if (!fromCaller && !fromCallee)
      return ack?.({ error: 'Not a call participant.' });

    const signal = payload?.signal;

    if (!signal || typeof signal !== 'object' ||
        !['offer', 'answer', 'candidate'].includes(signal.type))
      return ack?.({ error: 'Invalid signal.' });

    let signalSize;
    try {
      signalSize = JSON.stringify(signal).length;
    } catch {
      return ack?.({ error: 'Invalid signal.' });
    }

    if (signalSize > 20000)
      return ack?.({ error: 'Signal too large.' });

    const target = fromCaller
      ? call.calleeSocket
      : call.callerSocket;

    io.to(target).emit('call:signal', {
      callId: call.id,
      from: userId,
      signal,
    });

    ack?.({ ok: true });
  });

  socket.on('call:end', (payload, ack) => {
    const call = activeCalls.get(payload?.callId);

    if (!call)
      return ack?.({ error: 'Call unavailable.' });

    const isCaller =
      call.callerId === userId &&
      call.callerSocket === socket.id;

    const isCallee = call.state === 'active'
      ? call.calleeId === userId &&
        call.calleeSocket === socket.id
      : false;

    if (!isCaller && !isCallee)
      return ack?.({ error: 'Not a call participant.' });

    finishCall(call);
    ack?.({ ok: true });
  });

  socket.on('typing', payload => {
    const peerId = String(payload?.recipient || '');
    if (looksLikeId(peerId) && peerId !== userId)
      socket.to(`user:${peerId}`).emit('typing', { sender: userId, typing: !!payload?.typing });
  });

  socket.on('disconnect', () => {
    const callId = userCallIds.get(userId);
    const call = activeCalls.get(callId);

    if (call && (
      call.callerSocket === socket.id ||
      call.calleeSocket === socket.id
    )) {
      finishCall(call, 'disconnected');
    }

    const remaining = (onlineCount.get(userId) || 1) - 1;
    if (remaining <= 0) {
      onlineCount.delete(userId);
      io.emit('presence', { userId, online: false });
    } else onlineCount.set(userId, remaining);
  });
});

/* ---------- Errors and lifecycle ---------- */
app.use((_req, res) => res.status(404).json({ error: 'Not found' }));
app.use((error, _req, res, _next) => {
  console.error(error);
  res.status(500).json({ error: 'Internal server error' });
});

await mongoose.connect(MONGO_URI);
// Existing accounts were created before email verification existed. Migrate them once.
await User.updateMany({ emailVerified: { $exists: false } }, { $set: { emailVerified: true } });
server.listen(PORT, '0.0.0.0', () => console.log(`NexChat backend listening on ${PORT}`));


/* ---------- LifeSync Reminder Scheduler ---------- */
// Single-backend-replica scheduler. Use a distributed job queue for EKS.
const REMINDER_WINDOW_MS = 15 * 60_000;
let reminderRunning = false;

const checkLifeSyncReminders = async () => {
  if (reminderRunning) return;
  reminderRunning = true;

  try {
    const now = new Date();

    const plans = await LifePlan.find({
      status: 'accepted',
      dueAt: {
        $gt: now,
        $lte: new Date(now.getTime() + REMINDER_WINDOW_MS),
      },
      $or: [
        { reminderCreatorSentAt: null },
        { reminderPeerSentAt: null },
      ],
    }).sort({ dueAt: 1 }).limit(20);

    for (const plan of plans) {
      const participants = [
        {
          id: plan.createdBy,
          field: 'reminderCreatorSentAt',
        },
        {
          id: plan.sharedWith,
          field: 'reminderPeerSentAt',
        },
      ];

      for (const participant of participants) {
        if (plan[participant.field]) continue;

        try {
          const user = await User.findOne({
            _id: participant.id,
            emailVerified: { $ne: false },
          }).select('name email');

          if (!user) {
            console.warn('LifeSync reminder recipient unavailable');
            continue;
          }

          const dateText = new Date(plan.dueAt).toLocaleString(
            'en-IN',
            {
              timeZone: 'Asia/Kolkata',
              dateStyle: 'medium',
              timeStyle: 'short',
            }
          );

          await mailTransport.sendMail({
            from: `"NexChat" <${process.env.SMTP_USER}>`,
            to: user.email,
            subject: `LifeSync Reminder: ${plan.title}`,
            text: [
              `Hi ${user.name},`,
              '',
              'Your accepted LifeSync plan is coming up!',
              '',
              `Plan: ${plan.title}`,
              `Time: ${dateText} IST`,
              plan.description
                ? `Details: ${plan.description}`
                : '',
              '',
              'Open NexChat to view your shared plan.',
              '',
              '— NexChat LifeSync',
            ].filter(Boolean).join('\n'),
          });

          await LifePlan.updateOne(
            {
              _id: plan._id,
              status: 'accepted',
              [participant.field]: null,
            },
            { $set: { [participant.field]: new Date() } }
          );

          console.log(
            `LifeSync reminder sent for plan ${plan._id}`
          );
        } catch (error) {
          console.error(
            'LifeSync reminder delivery failed:',
            error.message
          );
        }
      }

      // Mark the whole plan as reminded once both emails are recorded.
      const latest = await LifePlan.findById(plan._id);
      if (
        latest?.status === 'accepted' &&
        latest.reminderCreatorSentAt &&
        latest.reminderPeerSentAt &&
        !latest.reminderSentAt
      ) {
        await LifePlan.updateOne(
          { _id: plan._id, reminderSentAt: null },
          { $set: { reminderSentAt: new Date() } }
        );
      }
    }
  } catch (error) {
    console.error('LifeSync reminder scheduler:', error.message);
  } finally {
    reminderRunning = false;
  }
};

const reminderInterval = setInterval(
  checkLifeSyncReminders,
  60_000
);

// Also check once when the backend starts.
void checkLifeSyncReminders();



const stop = async () => {
  clearInterval(reminderInterval);
  io.close();
  server.close();
  await mongoose.disconnect();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
