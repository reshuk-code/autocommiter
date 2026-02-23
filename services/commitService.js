const axios = require('axios');

// ── Key pool (deduplicated) ───────────────────────────────────
const API_KEYS = [...new Set([
  process.env.OPENROUTER_API_KEY,
  process.env.OPENROUTER_API_KEY_2,
  process.env.OPENROUTER_API_KEY_3,
].filter(Boolean))];

const FREE_MODEL = process.env.FREE_MODEL || 'sourceful/riverflow-v2-pro';
const PAID_MODEL = 'anthropic/claude-haiku-4-5';

// Round-robin key index (shared across all sessions)
let keyIndex = 0;

// ── Safe mode calculator ──────────────────────────────────────
// OpenRouter free tier ≈ 20 requests/day per key (conservative)
const DAILY_REQ_PER_KEY = 20;

function calcSafeMode() {
  const keys = API_KEYS.length;
  const totalDailyReqs = keys * DAILY_REQ_PER_KEY;
  const rawMins = Math.ceil((24 * 60) / totalDailyReqs);
  // Round up to nearest 5 min, minimum 30
  const safeMins = Math.max(30, Math.ceil(rawMins / 5) * 5);
  return {
    keys,
    dailyCapacity: totalDailyReqs,
    safeIntervalMins: safeMins,
    commitsPerDay: Math.floor((24 * 60) / safeMins),
    model: PAID_MODEL,
    freeModel: FREE_MODEL,
  };
}

// ── Helpers ───────────────────────────────────────────────────
const commitVerbs    = ['Add','Implement','Create','Refactor','Introduce','Extract','Build','Define','Optimize','Enhance'];
const commitSuffixes = ['utility','module','helper','implementation','handler','processor','manager','builder','service','core'];
const langs          = ['python','javascript','typescript','go','rust','java'];
const extMap         = { python:'py', javascript:'js', typescript:'ts', go:'go', rust:'rs', java:'java' };

function pick(arr)   { return arr[Math.floor(Math.random() * arr.length)]; }
function sanitize(s) { return s.replace(/\s+/g,'_').replace(/[^a-z0-9_]/g,'').slice(0,30); }
function commitMsg(topic, lang) { return `${pick(commitVerbs)} ${topic.toLowerCase()} ${pick(commitSuffixes)} in ${lang}`; }

function buildPrompt(topic, lang) {
  return pick([
    `Write a clean, well-commented ${lang} utility module about "${topic}". Include 2–3 functions with docstrings. No external library imports. Return code only, no markdown.`,
    `Create a ${lang} implementation of a "${topic}" algorithm with inline comments explaining the logic. Return code only, no markdown.`,
    `Write a ${lang} helper class for "${topic}" with error handling. Return code only, no markdown.`,
  ]);
}

// ── Single AI attempt (one key, one model) ────────────────────
async function tryAI(key, model, prompt) {
  const res = await axios.post('https://openrouter.ai/api/v1/chat/completions', {
    model,
    max_tokens: 700,
    messages: [{ role: 'user', content: prompt }]
  }, {
    timeout: 30000,
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': 'https://autocommiter.app',
      'X-Title': 'AutoCommiter'
    }
  });
  const text = res.data.choices?.[0]?.message?.content || '';
  if (!text.trim()) throw new Error('Empty response from model');
  return text;
}

// ── AI call with retry + key rotation + free model fallback ───
// maxRetries: how many times to retry per attempt before moving to next key/model
async function callAI(prompt, maxRetries = 3) {
  const allErrors = [];

  // Phase 1: paid model, rotate through keys, each with retries
  for (let k = 0; k < API_KEYS.length; k++) {
    const key = API_KEYS[(keyIndex + k) % API_KEYS.length];

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        const text = await tryAI(key, PAID_MODEL, prompt);
        keyIndex = (keyIndex + k + 1) % API_KEYS.length; // advance round-robin
        return { text, usedKey: k + 1, model: PAID_MODEL, attempt };
      } catch (e) {
        const msg = e.response?.data?.error?.message || e.message;
        allErrors.push(`[Paid] Key${k+1} attempt${attempt}: ${msg}`);
        if (attempt < maxRetries) await sleep(800 * attempt); // brief back-off between retries
      }
    }
  }

  // Phase 2: free model fallback, rotate through keys, each with retries
  console.warn('[AI] All paid attempts exhausted, falling back to free model:', FREE_MODEL);
  for (let k = 0; k < API_KEYS.length; k++) {
    const key = API_KEYS[k];

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        const text = await tryAI(key, FREE_MODEL, prompt);
        return { text, usedKey: k + 1, model: FREE_MODEL, attempt };
      } catch (e) {
        const msg = e.response?.data?.error?.message || e.message;
        allErrors.push(`[Free] Key${k+1} attempt${attempt}: ${msg}`);
        if (attempt < maxRetries) await sleep(800 * attempt);
      }
    }
  }

  throw new Error('All keys & models exhausted:\n' + allErrors.slice(-6).join('\n'));
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

// ── GitHub push ───────────────────────────────────────────────
async function pushFileToGitHub(ghToken, repoOwner, repoName, branch, path, content, message) {
  const baseUrl = `https://api.github.com/repos/${repoOwner}/${repoName}/contents/${path}`;
  const headers = { Authorization:`Bearer ${ghToken}`, Accept:'application/vnd.github+json', 'Content-Type':'application/json' };

  let sha = null;
  try { const c = await axios.get(`${baseUrl}?ref=${branch}`, { headers, timeout: 10000 }); sha = c.data.sha; } catch (_) {}

  await axios.put(baseUrl, { message, content: Buffer.from(content).toString('base64'), branch, ...(sha ? { sha } : {}) }, { headers, timeout: 15000 });
}

// ── Main export ───────────────────────────────────────────────
async function doCommit(session) {
  const topic     = pick(session.topics);
  const lang      = pick(langs);
  const filename  = `src/${sanitize(topic.toLowerCase())}_${Date.now()}.${extMap[lang]}`;
  const message   = commitMsg(topic, lang);
  const prompt    = buildPrompt(topic, lang);
  const maxRetries = session.maxRetries || 3;

  const { text, usedKey, model, attempt } = await callAI(prompt, maxRetries);
  const code = text.replace(/```[\w]*\n?/g,'').replace(/```/g,'').trim();
  if (!code) throw new Error('AI returned empty code after cleanup');

  await pushFileToGitHub(session.ghToken, session.repoOwner, session.repoName, session.branch, filename, code, message);

  return { commitMsg: message, filename, meta: { usedKey, model, attempt } };
}

module.exports = { doCommit, calcSafeMode };
