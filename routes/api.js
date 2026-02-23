const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const axios = require('axios');
const Session = require('../models/Session');
const { doCommit } = require('../services/commitService');

// GET GitHub user info
router.get('/github/user', async (req, res) => {
  const token = req.headers['x-gh-token'];
  if (!token) return res.status(400).json({ error: 'No token' });

  try {
    const r = await axios.get('https://api.github.com/user', {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' }
    });
    res.json(r.data);
  } catch (e) {
    res.status(401).json({ error: 'Invalid token or insufficient permissions' });
  }
});

// GET GitHub repos
router.get('/github/repos', async (req, res) => {
  const token = req.headers['x-gh-token'];
  if (!token) return res.status(400).json({ error: 'No token' });

  try {
    const r = await axios.get('https://api.github.com/user/repos?per_page=100&sort=updated', {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' }
    });
    res.json(r.data);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST start session
router.post('/sessions/start', async (req, res) => {
  const { ghToken, ghLogin, ghAvatar, repoFullName, repoOwner, repoName, branch, topics, intervalMs, days } = req.body;

  if (!ghToken || !repoFullName || !intervalMs || !days) {
    return res.status(400).json({ error: 'Missing required fields' });
  }

  const endTime = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  const sessionId = uuidv4();
  const nextCommitAt = new Date(Date.now() + intervalMs);

  const session = await Session.create({
    sessionId,
    ghToken,
    ghLogin,
    ghAvatar,
    repoFullName,
    repoOwner,
    repoName,
    branch: branch || 'main',
    topics,
    intervalMs,
    endTime,
    nextCommitAt,
    logs: [
      { type: 'info', msg: `Session started on ${repoFullName} (branch: ${branch})` },
      { type: 'info', msg: `Interval: every ${Math.round(intervalMs/60000)} min for ${days} days` }
    ]
  });

  // First commit immediately (non-blocking)
  runCommit(session._id).catch(console.error);

  res.json({ sessionId });
});

// GET session status
router.get('/sessions/:sessionId', async (req, res) => {
  const session = await Session.findOne({ sessionId: req.params.sessionId }).lean();
  if (!session) return res.status(404).json({ error: 'Session not found' });
  // Mask token for response
  const { ghToken, ...safe } = session;
  res.json(safe);
});

// GET sessions by token (to recover existing session)
router.get('/sessions', async (req, res) => {
  const token = req.headers['x-gh-token'];
  if (!token) return res.status(400).json({ error: 'No token' });

  const sessions = await Session.find({ ghToken: token, active: true })
    .select('-ghToken')
    .sort({ createdAt: -1 })
    .lean();
  res.json(sessions);
});

// POST stop session
router.post('/sessions/:sessionId/stop', async (req, res) => {
  const session = await Session.findOne({ sessionId: req.params.sessionId });
  if (!session) return res.status(404).json({ error: 'Session not found' });

  session.active = false;
  session.logs.push({ type: 'info', msg: `Session stopped manually. Total commits: ${session.commits}` });
  await session.save();

  res.json({ success: true });
});

// Internal: run a single commit for a session
async function runCommit(sessionDbId) {
  const session = await Session.findById(sessionDbId);
  if (!session || !session.active) return;

  try {
    session.logs.push({ type: 'info', msg: 'Calling AI to generate code...' });
    await session.save();

    const { commitMsg, filename } = await doCommit(session);

    session.commits++;
    session.files++;
    session.lastCommitAt = new Date();
    session.nextCommitAt = new Date(Date.now() + session.intervalMs);
    session.logs.push({ type: 'success', msg: `Committed: "${commitMsg}"` });
    session.logs.push({ type: 'info', msg: `File: ${filename}` });

    // Keep logs trimmed to last 100
    if (session.logs.length > 100) session.logs = session.logs.slice(-100);

    await session.save();
  } catch (e) {
    session.logs.push({ type: 'error', msg: `Commit failed: ${e.message}` });
    await session.save();
  }
}

module.exports = { router, runCommit };
