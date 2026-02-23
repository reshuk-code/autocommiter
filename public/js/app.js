/* ─── Background Canvas ───────────────────────────────────────── */
(function() {
  const canvas = document.getElementById('bg-canvas');
  const ctx = canvas.getContext('2d');
  let W, H;

  function resize() {
    W = canvas.width = window.innerWidth;
    H = canvas.height = window.innerHeight;
  }
  resize();
  window.addEventListener('resize', resize);

  const GRID = 48;
  let t = 0;

  function draw() {
    ctx.clearRect(0, 0, W, H);
    ctx.strokeStyle = `rgba(0,229,255,0.035)`;
    ctx.lineWidth = 1;

    // Vertical lines
    for (let x = 0; x < W; x += GRID) {
      ctx.beginPath();
      ctx.moveTo(x, 0); ctx.lineTo(x, H);
      ctx.stroke();
    }
    // Horizontal lines
    for (let y = 0; y < H; y += GRID) {
      ctx.beginPath();
      ctx.moveTo(0, y); ctx.lineTo(W, y);
      ctx.stroke();
    }

    // Glowing node intersections
    const time = t * 0.0008;
    for (let gx = 0; gx < W; gx += GRID * 4) {
      for (let gy = 0; gy < H; gy += GRID * 4) {
        const wave = (Math.sin(time + gx * 0.01) + Math.sin(time * 1.3 + gy * 0.012)) * 0.5;
        const a = Math.max(0, wave * 0.08);
        ctx.beginPath();
        ctx.arc(gx, gy, 2, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(0,229,255,${a})`;
        ctx.fill();
      }
    }

    t++;
    requestAnimationFrame(draw);
  }
  draw();
})();

/* ─── State ─────────────────────────────────────────────────────── */
let ghToken = null;
let ghUser = null;
let allRepos = [];
let selectedRepo = null;
let currentSessionId = null;
let pollInterval = null;

/* ─── Init ──────────────────────────────────────────────────────── */
window.addEventListener('DOMContentLoaded', () => {
  const saved = localStorage.getItem('gh_token');
  if (saved) {
    document.getElementById('pat-input').value = saved;
    connectGitHub(true);
  }
  updateIntervalDisplay();
  updateDaysDisplay();
  updateEstimate();

  document.getElementById('interval-range').addEventListener('input', updateEstimate);
  document.getElementById('days-range').addEventListener('input', updateEstimate);
  document.getElementById('pat-input').addEventListener('keydown', e => {
    if (e.key === 'Enter') connectGitHub();
  });
});

/* ─── Auth ──────────────────────────────────────────────────────── */
async function connectGitHub(silent = false) {
  const token = document.getElementById('pat-input').value.trim();
  if (!token) { showError('auth-error', 'Please enter your Personal Access Token'); return; }

  const btn = document.getElementById('connect-btn');
  if (!silent) {
    btn.innerHTML = '<span class="spinner"></span>';
    btn.disabled = true;
  }
  hideError('auth-error');

  try {
    const data = await apiCall('/api/github/user', { 'x-gh-token': token });
    ghToken = token;
    ghUser = data;
    localStorage.setItem('gh_token', token);
    await loadRepos();
    await checkActiveSessions();
    showMain();
    setHeaderStatus('Connected', 'cyan');
  } catch(e) {
    showError('auth-error', e.message || 'Authentication failed');
    setHeaderStatus('Error', 'red');
  } finally {
    btn.innerHTML = `<svg class="btn-icon" viewBox="0 0 24 24" fill="currentColor"><path d="M12 0C5.374 0 0 5.373 0 12c0 5.302 3.438 9.8 8.207 11.387.599.111.793-.261.793-.577v-2.234c-3.338.726-4.033-1.416-4.033-1.416-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.176 0 0 1.008-.322 3.301 1.23A11.509 11.509 0 0 1 12 5.803c1.02.005 2.047.138 3.006.404 2.291-1.552 3.297-1.23 3.297-1.23.653 1.653.242 2.874.118 3.176.77.84 1.235 1.911 1.235 3.221 0 4.609-2.807 5.624-5.479 5.921.43.372.823 1.102.823 2.222v3.293c0 .319.192.694.801.576C20.566 21.797 24 17.3 24 12c0-6.627-5.373-12-12-12z"/></svg> Authenticate with GitHub`;
    btn.disabled = false;
  }
}

function logout() {
  localStorage.removeItem('gh_token');
  localStorage.removeItem('ac_session_id');
  ghToken = null; ghUser = null; selectedRepo = null; allRepos = [];
  currentSessionId = null;
  stopPolling();
  document.getElementById('pat-input').value = '';
  show('auth-section');
  hide('main-section');
  hide('running-section');
  setHeaderStatus('Ready', 'green');
}

function togglePatVisibility() {
  const inp = document.getElementById('pat-input');
  inp.type = inp.type === 'password' ? 'text' : 'password';
}

/* ─── Repos ─────────────────────────────────────────────────────── */
async function loadRepos() {
  document.getElementById('repo-list').innerHTML = '<div class="empty-state"><span class="spinner"></span><span>Loading repositories...</span></div>';
  try {
    allRepos = await apiCall('/api/github/repos', { 'x-gh-token': ghToken });
    renderRepos(allRepos);
  } catch(e) {
    document.getElementById('repo-list').innerHTML = '<div class="empty-state">Failed to load repos</div>';
  }
}

function renderRepos(repos) {
  const list = document.getElementById('repo-list');
  if (!repos.length) {
    list.innerHTML = '<div class="empty-state">No repositories found</div>';
    return;
  }
  list.innerHTML = repos.map(r => `
    <div class="repo-item ${selectedRepo?.full_name === r.full_name ? 'selected' : ''}"
         onclick="selectRepo('${r.full_name}')">
      <div class="repo-info">
        <div class="repo-name">${r.name}</div>
        <div class="repo-sub">${r.full_name} · ${r.default_branch || 'main'}</div>
      </div>
      <span class="repo-tag ${r.private ? 'tag-private' : 'tag-public'}">${r.private ? '🔒 Private' : '◯ Public'}</span>
    </div>
  `).join('');
}

function filterRepos() {
  const q = document.getElementById('repo-search').value.toLowerCase();
  renderRepos(allRepos.filter(r =>
    r.name.toLowerCase().includes(q) || r.full_name.toLowerCase().includes(q)
  ));
}

function selectRepo(fullName) {
  selectedRepo = allRepos.find(r => r.full_name === fullName);
  document.getElementById('selected-repo-display').textContent = fullName;
  document.getElementById('branch-input').value = selectedRepo?.default_branch || 'main';
  const q = document.getElementById('repo-search').value.toLowerCase();
  renderRepos(allRepos.filter(r => !q || r.name.toLowerCase().includes(q) || r.full_name.toLowerCase().includes(q)));
}

/* ─── Active Sessions Recovery ───────────────────────────────── */
async function checkActiveSessions() {
  try {
    const sessions = await apiCall('/api/sessions', { 'x-gh-token': ghToken });
    const container = document.getElementById('active-sessions-section');
    const listEl = document.getElementById('active-sessions-list');
    const pill = document.getElementById('active-sessions-pill');
    const count = document.getElementById('active-count');

    if (sessions.length) {
      count.textContent = sessions.length;
      pill.style.display = 'flex';
      show('active-sessions-section');

      listEl.innerHTML = sessions.map(s => `
        <div class="session-row">
          <div class="session-info">
            <div class="session-repo">${s.repoFullName}</div>
            <div class="session-meta">${s.commits} commits · ends ${new Date(s.endTime).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'})}</div>
          </div>
          <button class="session-resume" onclick="resumeSession('${s.sessionId}')">Resume →</button>
        </div>
      `).join('');
    } else {
      hide('active-sessions-section');
      pill.style.display = 'none';
    }
  } catch(_) {}
}

function resumeSession(sessionId) {
  currentSessionId = sessionId;
  localStorage.setItem('ac_session_id', sessionId);
  showRunning();
  startPolling();
}

/* ─── Sliders & Estimate ────────────────────────────────────── */
function updateIntervalDisplay() {
  const v = +document.getElementById('interval-range').value;
  document.getElementById('interval-display').textContent = v >= 60 ? `${Math.floor(v/60)}h${v%60?v%60+'m':''}` : `${v}m`;
}
function updateDaysDisplay() {
  document.getElementById('days-display').textContent = document.getElementById('days-range').value + 'd';
}
function updateEstimate() {
  updateIntervalDisplay();
  updateDaysDisplay();
  const mins = +document.getElementById('interval-range').value;
  const days = +document.getElementById('days-range').value;
  const est = Math.floor(days * 24 * 60 / mins);
  const end = new Date(Date.now() + days * 86400000);
  document.getElementById('est-commits').textContent = est;
  document.getElementById('est-enddate').textContent = end.toLocaleDateString('en-US',{month:'short',day:'numeric'});
  document.getElementById('est-files').textContent = est + ' files';
}

/* ─── Topics ─────────────────────────────────────────────────── */
function toggleTopic(el) { el.classList.toggle('active'); }
function getActiveTopics() {
  return [...document.querySelectorAll('.topic.active')].map(el => el.textContent.trim());
}

/* ─── Start Session ──────────────────────────────────────────── */
async function startAutoCommit() {
  if (!selectedRepo) { showError('start-error', 'Please select a repository first'); return; }
  const topics = getActiveTopics();
  if (!topics.length) { showError('start-error', 'Select at least one code topic'); return; }

  hideError('start-error');
  const btn = document.getElementById('start-btn');
  btn.innerHTML = '<span class="spinner"></span> Launching...';
  btn.disabled = true;

  const intervalMs = +document.getElementById('interval-range').value * 60 * 1000;
  const days = +document.getElementById('days-range').value;
  const branch = document.getElementById('branch-input').value.trim() || 'main';

  try {
    const res = await apiCall('/api/sessions/start', {}, 'POST', {
      ghToken,
      ghLogin: ghUser.login,
      ghAvatar: ghUser.avatar_url,
      repoFullName: selectedRepo.full_name,
      repoOwner: selectedRepo.owner.login,
      repoName: selectedRepo.name,
      branch,
      topics,
      intervalMs,
      days
    });

    currentSessionId = res.sessionId;
    localStorage.setItem('ac_session_id', currentSessionId);
    showRunning();
    startPolling();
  } catch(e) {
    showError('start-error', e.message || 'Failed to start session');
    btn.innerHTML = '⚡ Launch AutoCommiter';
    btn.disabled = false;
  }
}

/* ─── Poll Session Status ────────────────────────────────────── */
function startPolling() {
  refreshSession();
  if (pollInterval) clearInterval(pollInterval);
  pollInterval = setInterval(refreshSession, 8000);
}

function stopPolling() {
  if (pollInterval) { clearInterval(pollInterval); pollInterval = null; }
}

async function refreshSession() {
  if (!currentSessionId) return;
  try {
    const s = await apiCall(`/api/sessions/${currentSessionId}`);
    updateRunningUI(s);
    if (!s.active) {
      stopPolling();
      addLogEntry('info', 'Session ended.');
      setHeaderStatus('Completed', 'green');
    }
  } catch(e) {
    console.error('Poll error:', e);
  }
}

function updateRunningUI(s) {
  // Stats
  document.getElementById('stat-commits').textContent = s.commits;
  document.getElementById('stat-files').textContent = s.files;

  const daysLeft = Math.max(0, ((new Date(s.endTime) - Date.now()) / 86400000)).toFixed(1);
  document.getElementById('stat-days-left').textContent = daysLeft + 'd';

  // Next commit countdown
  if (s.nextCommitAt) {
    const diff = new Date(s.nextCommitAt) - Date.now();
    if (diff > 0) {
      const m = Math.floor(diff / 60000);
      const sec = Math.floor((diff % 60000) / 1000);
      document.getElementById('stat-next').textContent = `${m}:${sec.toString().padStart(2,'0')}`;
    } else {
      document.getElementById('stat-next').textContent = 'Now…';
    }
  }

  // Progress
  const total = new Date(s.endTime) - new Date(s.startTime);
  const done = Date.now() - new Date(s.startTime);
  const pct = Math.min(100, Math.round(done / total * 100));
  document.getElementById('progress-fill').style.width = pct + '%';
  document.getElementById('prog-pct').textContent = pct + '%';

  // Repo name
  document.getElementById('run-repo-name').textContent = s.repoFullName;

  // Logs
  const terminal = document.getElementById('log-terminal');
  const existingCount = terminal.querySelectorAll('.log-entry').length;
  const newLogs = s.logs.slice(existingCount);
  newLogs.forEach(l => addLogEntry(l.type, l.msg, l.time));

  // Last commit
  const successLogs = s.logs.filter(l => l.type === 'success');
  if (successLogs.length) {
    const last = successLogs[successLogs.length - 1];
    document.getElementById('lc-msg').textContent = last.msg;
    const fileLogs = s.logs.filter(l => l.msg.startsWith('File:'));
    if (fileLogs.length) document.getElementById('lc-file').textContent = fileLogs[fileLogs.length - 1].msg;
  }

  // Header status
  if (s.active) setHeaderStatus('Running', 'green');
}

function addLogEntry(type, msg, time) {
  const terminal = document.getElementById('log-terminal');
  const d = new Date(time || Date.now());
  const t = d.toLocaleTimeString('en-US', { hour12: false });
  const el = document.createElement('div');
  el.className = 'log-entry';
  el.innerHTML = `
    <span class="log-time">${t}</span>
    <span class="log-type ${type}">${type.toUpperCase()}</span>
    <span class="log-msg ${type === 'error' ? 'error-msg-text' : type === 'success' ? 'success-msg' : ''}">${escHtml(msg)}</span>
  `;
  terminal.appendChild(el);
  terminal.scrollTop = terminal.scrollHeight;
}

function clearLog() {
  document.getElementById('log-terminal').innerHTML = '';
}

/* ─── Stop Session ───────────────────────────────────────────── */
async function stopSession() {
  if (!currentSessionId) return;
  if (!confirm('Stop this session? Commits will no longer be made.')) return;

  try {
    await apiCall(`/api/sessions/${currentSessionId}/stop`, {}, 'POST');
    stopPolling();
    localStorage.removeItem('ac_session_id');
    currentSessionId = null;
    setTimeout(() => {
      showMain();
      checkActiveSessions();
      setHeaderStatus('Ready', 'green');
    }, 1500);
    addLogEntry('info', 'Session stopped by user.');
  } catch(e) {
    alert('Error stopping session: ' + e.message);
  }
}

/* ─── UI Transitions ──────────────────────────────────────────── */
function showMain() {
  hide('auth-section');
  show('main-section');
  hide('running-section');
  document.getElementById('user-avatar').src = ghUser.avatar_url;
  document.getElementById('user-name').textContent = ghUser.name || ghUser.login;
  document.getElementById('user-handle').textContent = `@${ghUser.login}`;

  // Check if there's a saved session
  const saved = localStorage.getItem('ac_session_id');
  if (saved) {
    currentSessionId = saved;
    resumeSession(saved);
  }
}

function showRunning() {
  hide('auth-section');
  hide('main-section');
  show('running-section');
  document.getElementById('log-terminal').innerHTML = '';
  setHeaderStatus('Running', 'green');
}

function showConfig() {
  stopPolling();
  hide('running-section');
  show('main-section');
  setHeaderStatus('Ready', 'green');
}

/* ─── API Helper ─────────────────────────────────────────────── */
async function apiCall(url, headers = {}, method = 'GET', body = null) {
  const opts = {
    method,
    headers: { 'Content-Type': 'application/json', ...headers }
  };
  if (body) opts.body = JSON.stringify(body);

  const res = await fetch(url, opts);
  const data = await res.json();

  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

/* ─── Header Status ──────────────────────────────────────────── */
function setHeaderStatus(text, color) {
  const pill = document.getElementById('header-status');
  const dot = pill.querySelector('.pill-dot');
  const txt = pill.querySelector('.pill-text');
  txt.textContent = text;
  const colors = { cyan: ['rgba(0,229,255,0.05)', 'rgba(0,229,255,0.2)', '#00e5ff'], green: ['rgba(57,255,20,0.05)', 'rgba(57,255,20,0.2)', '#39ff14'], red: ['rgba(255,45,85,0.05)', 'rgba(255,45,85,0.2)', '#ff2d55'] };
  const [bg, border, clr] = colors[color] || colors.green;
  pill.style.background = bg;
  pill.style.borderColor = border;
  pill.style.color = clr;
  dot.style.background = clr;
  dot.style.boxShadow = `0 0 8px ${clr}`;
}

/* ─── Helpers ─────────────────────────────────────────────────── */
function show(id) { document.getElementById(id).classList.remove('hidden'); }
function hide(id) { document.getElementById(id).classList.add('hidden'); }
function showError(id, msg) { const el = document.getElementById(id); el.textContent = '⚠ ' + msg; el.style.display = 'block'; }
function hideError(id) { document.getElementById(id).style.display = 'none'; }
function escHtml(s) { return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
