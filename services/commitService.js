const axios = require('axios');

const OPENROUTER_KEY = process.env.OPENROUTER_KEY;

const commitVerbs = ['Add', 'Implement', 'Create', 'Refactor', 'Introduce', 'Extract', 'Build', 'Define', 'Optimize', 'Enhance'];
const commitSuffixes = ['utility', 'module', 'helper', 'implementation', 'handler', 'processor', 'manager', 'builder', 'service', 'core'];
const langs = ['python', 'javascript', 'typescript', 'go', 'rust', 'java'];
const extMap = { python: 'py', javascript: 'js', typescript: 'ts', go: 'go', rust: 'rs', java: 'java' };

function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }

function sanitizeName(s) {
  return s.replace(/\s+/g, '_').replace(/[^a-z0-9_]/g, '').slice(0, 30);
}

function generateCommitMsg(topic, lang) {
  return `${pick(commitVerbs)} ${topic.toLowerCase()} ${pick(commitSuffixes)} in ${lang}`;
}

async function generateCode(topic, lang) {
  const prompts = [
    `Write a clean, well-commented ${lang} utility module about ${topic}. Include at least 2 functions with docstrings. No imports from external libraries. Output code only, no markdown fences.`,
    `Create a ${lang} implementation of a ${topic} algorithm or data structure. Include comments explaining the logic. Output code only, no markdown fences.`,
    `Write a ${lang} helper class related to ${topic} with proper error handling. Output code only, no markdown fences.`,
  ];

  const res = await axios.post('https://openrouter.ai/api/v1/chat/completions', {
    model: 'anthropic/claude-haiku-4-5',
    max_tokens: 800,
    messages: [{ role: 'user', content: pick(prompts) }]
  }, {
    headers: {
      'Authorization': `Bearer ${OPENROUTER_KEY}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': 'https://autocommiter.app',
      'X-Title': 'AutoCommiter'
    }
  });

  let text = res.data.choices?.[0]?.message?.content || '';
  text = text.replace(/```[\w]*\n?/g, '').replace(/```/g, '').trim();
  return text;
}

async function pushFileToGitHub(ghToken, repoOwner, repoName, branch, path, content, message) {
  const baseUrl = `https://api.github.com/repos/${repoOwner}/${repoName}/contents/${path}`;
  const headers = {
    Authorization: `Bearer ${ghToken}`,
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json'
  };

  let sha = null;
  try {
    const check = await axios.get(`${baseUrl}?ref=${branch}`, { headers });
    sha = check.data.sha;
  } catch (_) {}

  const body = {
    message,
    content: Buffer.from(content).toString('base64'),
    branch
  };
  if (sha) body.sha = sha;

  await axios.put(baseUrl, body, { headers });
}

async function doCommit(session) {
  const topic = pick(session.topics);
  const lang = pick(langs);
  const ext = extMap[lang];
  const filename = `src/${sanitizeName(topic.toLowerCase())}_${Date.now()}.${ext}`;
  const commitMsg = generateCommitMsg(topic, lang);

  const code = await generateCode(topic, lang);
  if (!code) throw new Error('AI returned empty code');

  await pushFileToGitHub(
    session.ghToken,
    session.repoOwner,
    session.repoName,
    session.branch,
    filename,
    code,
    commitMsg
  );

  return { commitMsg, filename };
}

module.exports = { doCommit };
