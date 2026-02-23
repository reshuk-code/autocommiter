const express = require('express');
const router  = express.Router();
const { v4: uuidv4 } = require('uuid');
const axios   = require('axios');
const Session = require('../models/Session');
const { doCommit, calcSafeMode } = require('../services/commitService');

// ── Limits ────────────────────────────────────────────────────
const MIN_INTERVAL_MS     = 30 * 60 * 1000;   // 30 min hard floor
const MAX_COMMITS_PER_DAY = 10;
const MAX_ACTIVE_SESSIONS = 2;
const MAX_DAYS            = 14;
const MAX_RETRIES_LIMIT   = 5;

// ── Safe mode ─────────────────────────────────────────────────
router.get('/safe-mode', (req, res) => {
  res.json(calcSafeMode());
});

// ── GitHub: user ──────────────────────────────────────────────
router.get('/github/user', async (req, res) => {
  const token = req.headers['x-gh-token'];
  if (!token) return res.status(400).json({ error: 'No token provided' });
  try {
    const r = await axios.get('https://api.github.com/user', {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' }
    });
    res.json(r.data);
  } catch { res.status(401).json({ error: 'Invalid token or insufficient permissions' }); }
});

// ── GitHub: repos ─────────────────────────────────────────────
router.get('/github/repos', async (req, res) => {
  const token = req.headers['x-gh-token'];
  if (!token) return res.status(400).json({ error: 'No token' });
  try {
    const r = await axios.get('https://api.github.com/user/repos?per_page=100&sort=updated', {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' }
    });
    res.json(r.data);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Sessions: list active ─────────────────────────────────────
router.get('/sessions', async (req, res) => {
  const token = req.headers['x-gh-token'];
  if (!token) return res.status(400).json({ error: 'No token' });
  const sessions = await Session.find({ ghToken: token, active: true })
    .select('-ghToken').sort({ createdAt: -1 }).lean();
  res.json(sessions);
});

// ── Sessions: get one ─────────────────────────────────────────
router.get('/sessions/:sid', async (req, res) => {
  const s = await Session.findOne({ sessionId: req.params.sid }).lean();
  if (!s) return res.status(404).json({ error: 'Session not found' });
  const { ghToken, ...safe } = s;
  res.json(safe);
});

// ── Sessions: start ───────────────────────────────────────────
router.post('/sessions/start', async (req, res) => {
  const {
    ghToken, ghLogin, ghAvatar,
    repoFullName, repoOwner, repoName,
    branch, topics, intervalMs, days, maxRetries
  } = req.body;

  if (!ghToken || !repoFullName || !intervalMs || !days)
    return res.status(400).json({ error: 'Missing required fields' });

  // Clamp values
  const safeIntervalMs  = Math.max(Number(intervalMs), MIN_INTERVAL_MS);
  const safeDays        = Math.min(Number(days), MAX_DAYS);
  const safeMaxRetries  = Math.min(Math.max(Number(maxRetries) || 3, 1), MAX_RETRIES_LIMIT);
  const commitsPerDay   = Math.floor(24 * 60 * 60 * 1000 / safeIntervalMs);

  if (commitsPerDay > MAX_COMMITS_PER_DAY)
    return res.status(400).json({ error: `Interval too short — would make ${commitsPerDay}/day (max ${MAX_COMMITS_PER_DAY})` });

  const activeCount = await Session.countDocuments({ ghToken, active: true });
  if (activeCount >= MAX_ACTIVE_SESSIONS)
    return res.status(429).json({ error: `Already have ${activeCount} active session(s). Max is ${MAX_ACTIVE_SESSIONS}.` });

  const endTime   = new Date(Date.now() + safeDays * 24 * 60 * 60 * 1000);
  const sessionId = uuidv4();

  const session = await Session.create({
    sessionId, ghToken, ghLogin, ghAvatar,
    repoFullName, repoOwner, repoName,
    branch: branch || 'main',
    topics: Array.isArray(topics) ? topics : ['Algorithms'],
    intervalMs: safeIntervalMs,
    maxRetries: safeMaxRetries,
    endTime,
    nextCommitAt: new Date(Date.now() + safeIntervalMs),
    logs: [
      { type: 'info', msg: `Session started → ${repoFullName} (${branch || 'main'})` },
      { type: 'info', msg: `Interval: ${Math.round(safeIntervalMs/60000)}min · Duration: ${safeDays}d · Max retries: ${safeMaxRetries}` },
    ]
  });

  // First commit immediately
  runCommit(session._id).catch(console.error);
  res.json({ sessionId });
});

// ── Sessions: stop ────────────────────────────────────────────
router.post('/sessions/:sid/stop', async (req, res) => {
  const s = await Session.findOne({ sessionId: req.params.sid });
  if (!s) return res.status(404).json({ error: 'Session not found' });
  s.active = false;
  s.logs.push({ type: 'info', msg: `Stopped manually. Total commits: ${s.commits}` });
  await s.save();
  res.json({ success: true });
});

// ── Internal: run one commit ──────────────────────────────────
async function runCommit(sessionDbId) {
  const session = await Session.findById(sessionDbId);
  if (!session || !session.active) return;

  // Daily limit guard
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const todaySuccesses = session.logs.filter(l => l.type === 'success' && new Date(l.time) >= today);
  if (todaySuccesses.length >= MAX_COMMITS_PER_DAY) {
    const tomorrow = new Date(today.getTime() + 24 * 60 * 60 * 1000);
    session.nextCommitAt = tomorrow;
    session.logs.push({ type: 'info', msg: `Daily cap reached (${MAX_COMMITS_PER_DAY}/day). Resuming tomorrow.` });
    if (session.logs.length > 150) session.logs = session.logs.slice(-150);
    await session.save();
    return;
  }

  try {
    session.logs.push({ type: 'info', msg: `Generating code (max ${session.maxRetries} retries per key)…` });
    await session.save();

    const { commitMsg, filename, meta } = await doCommit(session);

    session.commits++;
    session.files++;
    session.lastCommitAt = new Date();
    session.nextCommitAt = new Date(Date.now() + session.intervalMs);
    session.logs.push({ type: 'success', msg: `Committed: "${commitMsg}"` });
    session.logs.push({ type: 'info',    msg: `File: ${filename}` });
    session.logs.push({ type: 'info',    msg: `Model: ${meta.model} · Key #${meta.usedKey} · Attempt ${meta.attempt}` });
  } catch (e) {
    session.nextCommitAt = new Date(Date.now() + session.intervalMs);
    session.logs.push({ type: 'error', msg: `All retries failed: ${e.message.split('\n')[0]}` });
  }

  if (session.logs.length > 150) session.logs = session.logs.slice(-150);
  await session.save();
}

module.exports = { router, runCommit };
