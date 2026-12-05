'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, 'data');
const STORE_FILE = path.join(DATA_DIR, 'store.json');
const PORT = Number(process.env.PORT || 3000);
const sessions = new Map();

function loadEnv() {
  const file = path.join(ROOT, '.env');
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (match && !Object.prototype.hasOwnProperty.call(process.env, match[1])) {
      process.env[match[1]] = match[2].replace(/^(["'])(.*)\1$/, '$2');
    }
  }
}

function loadStore() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(STORE_FILE)) return { users: [] };
  const store = JSON.parse(fs.readFileSync(STORE_FILE, 'utf8'));
  if (!store || !Array.isArray(store.users)) {
    throw new Error('data/store.json must contain a users array.');
  }
  return store;
}

let db = loadStore();

function save() {
  const temporary = STORE_FILE + '.tmp';
  fs.writeFileSync(temporary, JSON.stringify(db, null, 2) + '\n', 'utf8');
  fs.renameSync(temporary, STORE_FILE);
}

function send(res, status, value, extraHeaders = {}) {
  const payload = JSON.stringify(value);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(payload),
    ...extraHeaders
  });
  res.end(payload);
}

function body(req) {
  return new Promise((resolve, reject) => {
    let text = '';
    req.setEncoding('utf8');
    req.on('data', chunk => {
      text += chunk;
      if (Buffer.byteLength(text) > 25 * 1024 * 1024) {
        reject(new Error('Request is too large.'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!text) return resolve({});
      try { resolve(JSON.parse(text)); }
      catch { reject(new Error('Request body must be valid JSON.')); }
    });
    req.on('error', reject);
  });
}

function hash(password, salt = crypto.randomBytes(16).toString('hex')) {
  return { salt, hash: crypto.scryptSync(password, salt, 64).toString('hex') };
}

function verify(user, password) {
  if (!user || typeof user.salt !== 'string' || typeof user.hash !== 'string') return false;
  try {
    const saved = Buffer.from(user.hash, 'hex');
    const candidate = Buffer.from(hash(password, user.salt).hash, 'hex');
    return saved.length === candidate.length && crypto.timingSafeEqual(saved, candidate);
  } catch { return false; }
}

function login(res, user) {
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, user.id);
  res.setHeader('Set-Cookie', `smartai_session=${token}; HttpOnly; SameSite=Lax; Path=/`);
}

function currentUser(req) {
  const cookie = req.headers.cookie || '';
  const token = cookie.split(';').map(part => part.trim())
    .find(part => part.startsWith('smartai_session='))?.slice('smartai_session='.length);
  const id = token && sessions.get(token);
  return id ? db.users.find(user => user.id === id) || null : null;
}

function effectiveUsername(user) {
  return String(user.username || String(user.email || '').split('@')[0]).trim().toLowerCase();
}

function publicUser(user) {
  return { id: user.id, email: user.email, username: effectiveUsername(user), name: user.name };
}

function defaultData(name) {
  return { name, materials: [], notes: [], cards: [], quizzes: 0, history: [], videos: [], exams: [], focusSeconds: 0 };
}

function respondToApi(req, res, pathname) {
  if (req.method === 'POST' && pathname === '/api/auth/register') {
    return body(req).then(input => {
      const email = String(input.email || '').trim().toLowerCase();
      const username = String(input.username || '').trim().toLowerCase();
      const password = String(input.password || '');
      const name = String(input.name || username || email.split('@')[0]).trim().slice(0, 40);

      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return send(res, 400, { error: 'Enter a valid email address.' });
      if (!/^[a-z0-9_]{3,20}$/.test(username)) return send(res, 400, { error: 'Username must be 3-20 characters. Use letters, numbers or underscore.' });
      if (password.length < 8) return send(res, 400, { error: 'Password must be at least 8 characters.' });

      const duplicate = db.users.some(user => user.email.toLowerCase() === email || effectiveUsername(user) === username);
      if (duplicate) return send(res, 409, { error: 'Email or username already exists.' });

      const user = { id: crypto.randomUUID(), email, username, name, ...hash(password), data: defaultData(name) };
      db.users.push(user);
      save();
      login(res, user);
      return send(res, 201, { ok: true, user: publicUser(user) });
    }).catch(error => send(res, 400, { error: error.message }));
  }

  if (req.method === 'POST' && pathname === '/api/auth/login') {
    return body(req).then(input => {
      const identifier = String(input.email || input.username || '').trim().toLowerCase();
      const password = String(input.password || '');
      const matches = db.users.filter(user => user.email.toLowerCase() === identifier || effectiveUsername(user) === identifier);
      const user = matches.length === 1 ? matches[0] : null;
      if (!user || !verify(user, password)) return send(res, 401, { error: 'Email or password is incorrect.' });
      login(res, user);
      return send(res, 200, { ok: true, user: publicUser(user) });
    }).catch(error => send(res, 400, { error: error.message }));
  }

  if (req.method === 'POST' && pathname === '/api/auth/logout') {
    const cookie = req.headers.cookie || '';
    const token = cookie.split(';').map(part => part.trim()).find(part => part.startsWith('smartai_session='))?.slice('smartai_session='.length);
    if (token) sessions.delete(token);
    res.setHeader('Set-Cookie', 'smartai_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
    return send(res, 200, { ok: true });
  }

  const user = currentUser(req);
  if (req.method === 'GET' && pathname === '/api/me') {
    return user ? send(res, 200, { ok: true, user: publicUser(user) }) : send(res, 401, { ok: false });
  }
  if (!user) return send(res, 401, { error: 'Please sign in first.' });

  if (req.method === 'GET' && pathname === '/api/data') {
    return send(res, 200, { data: { ...defaultData(user.name), ...(user.data || {}) } });
  }
  if (req.method === 'PUT' && pathname === '/api/data') {
    return body(req).then(input => {
      if (!input || Array.isArray(input) || typeof input !== 'object') return send(res, 400, { error: 'Study data must be an object.' });
      user.data = { ...(user.data || defaultData(user.name)), ...input };
      save();
      return send(res, 200, { ok: true });
    }).catch(error => send(res, 400, { error: error.message }));
  }
  if (req.method === 'POST' && pathname === '/api/chat') {
    return body(req).then(async input => {
      const provider = String(process.env.AI_PROVIDER || 'gemini').toLowerCase();
      const messages = Array.isArray(input.messages) ? input.messages.slice(-12) : [];
      const materialText = Array.isArray(input.materials) ? input.materials.slice(0, 10).map(item => `${item.name || 'Study material'}:\n${String(item.text || '').slice(0, 12000)}`).join('\n\n') : '';
      const prompt = `${materialText ? `Use this study material when relevant:\n${materialText}\n\n` : ''}${messages.map(item => `${item.role === 'assistant' ? 'Assistant' : 'Student'}: ${String(item.content || '').slice(0, 8000)}`).join('\n')}`;
      if (provider === 'openai') {
        if (!process.env.OPENAI_API_KEY) return send(res, 503, { error: 'OpenAI is not configured. Add its key to .env.' });
        const model = process.env.OPENAI_MODEL || 'gpt-4o-mini';
        const response = await fetch('https://api.openai.com/v1/chat/completions', { method: 'POST', headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ model, messages: [{ role: 'user', content: prompt }] }) });
        const result = await response.json();
        if (!response.ok) return send(res, 502, { error: result.error?.message || 'AI service could not answer.' });
        return send(res, 200, { answer: result.choices?.[0]?.message?.content || 'No answer was returned.' });
      }
      if (!process.env.GEMINI_API_KEY || process.env.GEMINI_API_KEY.startsWith('paste-')) return send(res, 503, { error: 'Gemini is not configured. Add your API key to .env.' });
      const model = process.env.GEMINI_MODEL || 'gemini-2.0-flash';
      const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(process.env.GEMINI_API_KEY)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }) });
      const result = await response.json();
      if (!response.ok) return send(res, 502, { error: result.error?.message || 'AI service could not answer.' });
      return send(res, 200, { answer: result.candidates?.[0]?.content?.parts?.map(part => part.text || '').join('') || 'No answer was returned.' });
    }).catch(error => send(res, 502, { error: error.message || 'AI service could not answer.' }));
  }
  return send(res, 404, { error: 'API route not found.' });
}

const contentTypes = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  const origin = req.headers.origin || '';
  if (['http://127.0.0.1:5500', 'http://localhost:5500', 'http://127.0.0.1:5501', 'http://localhost:5501'].includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
    res.setHeader('Vary', 'Origin');
  }
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname); }
  catch { return send(res, 400, { error: 'Invalid URL.' }); }
  if (pathname.startsWith('/api/')) return respondToApi(req, res, pathname);
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'Method not allowed.' });
  const requested = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const file = path.resolve(ROOT, requested);
  if (!file.startsWith(ROOT + path.sep)) return send(res, 403, { error: 'Forbidden.' });
  fs.readFile(file, (error, content) => {
    if (error) return send(res, 404, { error: 'File not found.' });
    res.writeHead(200, { 'Content-Type': contentTypes[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    if (req.method === 'HEAD') return res.end();
    res.end(content);
  });
});

loadEnv();
server.listen(PORT, '127.0.0.1', () => console.log(`SmartAI backend running at http://127.0.0.1:${PORT}/`));
