'use strict';
const $ = selector => document.querySelector(selector);
let servers = [];
let account = null;
let sessionToken = sessionStorage.getItem('titancraft_session') || '';
let apiBase = localStorage.getItem('titancraft_api_url') || '';
const authCard = $('.auth-card');
const authTabs = $('.auth-tabs');
const apiLabel = document.createElement('label');
apiLabel.htmlFor = 'authApiUrl';
apiLabel.textContent = 'Hosting API URL';
const apiInput = document.createElement('input');
apiInput.id = 'authApiUrl';
apiInput.type = 'url';
apiInput.placeholder = 'https://your-host.example.com';
apiInput.autocomplete = 'url';
apiInput.value = apiBase;
const apiHint = document.createElement('p');
apiHint.className = 'panel-sub';
apiHint.textContent = 'Connect to your TitanCraftHost server machine before signing in.';
authCard.insertBefore(apiHint, authTabs);
authCard.insertBefore(apiInput, apiHint);
authCard.insertBefore(apiLabel, apiInput);
$('.auth-legal').textContent = 'Use your account session. Never enter a host administrator API key here.';
$('.user-mini small').textContent = 'Personal workspace';
$('.settings-card:last-child p').textContent = 'Your servers are linked to your account on the hosting backend. Keep your password private.';
$('.dialog-note').textContent = 'This creates a real server owned by your account on the connected host.';

function normalizeApiBase(value) {
  const base = String(value || '').trim().replace(/\/+$/, '');
  if (!base) throw new Error('Enter your hosting API URL first.');
  const parsed = new URL(base);
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(parsed.hostname))) {
    throw new Error('Use HTTPS for the hosting API. HTTP is allowed only for local testing.');
  }
  return base;
}
function api(path, options) {
  options = options || {};
  const headers = { Accept: 'application/json' };
  if (sessionToken) headers.Authorization = 'Bearer ' + sessionToken;
  if (options.body) headers['Content-Type'] = 'application/json';
  Object.assign(headers, options.headers || {});
  return fetch(normalizeApiBase(apiBase) + path, Object.assign({}, options, { headers })).then(async response => {
    const type = response.headers.get('content-type') || '';
    const data = type.includes('application/json') ? await response.json() : await response.text();
    if (!response.ok) throw new Error(data && data.error ? data.error : 'Request failed: HTTP ' + response.status);
    return data;
  });
}
function showAuthMessage(id, message, success) {
  const node = $(id);
  node.textContent = message;
  node.className = success ? 'auth-message success' : 'auth-message';
}
function authTab(tab) {
  $('#loginPanel').classList.toggle('hidden', tab !== 'login');
  $('#signupPanel').classList.toggle('hidden', tab !== 'signup');
  document.querySelectorAll('.auth-tab').forEach(button => button.classList.toggle('active', button.dataset.auth === tab));
}
document.querySelectorAll('[data-auth]').forEach(button => button.addEventListener('click', () => authTab(button.dataset.auth)));
document.querySelectorAll('[data-switch]').forEach(button => button.addEventListener('click', () => authTab(button.dataset.switch)));
document.querySelectorAll('.show-pass').forEach(button => button.addEventListener('click', () => {
  const input = $('#' + button.dataset.target);
  input.type = input.type === 'password' ? 'text' : 'password';
  button.textContent = input.type === 'password' ? 'Show' : 'Hide';
}));
apiInput.addEventListener('change', () => {
  try { apiBase = normalizeApiBase(apiInput.value); localStorage.setItem('titancraft_api_url', apiBase); }
  catch (error) { showAuthMessage('#loginMessage', error.message, false); }
});

async function loadServers() {
  const data = await api('/api/servers');
  servers = Array.isArray(data.servers) ? data.servers : [];
  render();
}
async function enter(user) {
  account = user;
  $('#authScreen').classList.add('hidden');
  $('#appShell').classList.remove('hidden');
  const displayName = account.name || 'Player';
  $('#sideName').textContent = $('#topName').textContent = displayName;
  $('#sideAvatar').textContent = $('#topAvatar').textContent = (displayName[0] || 'P').toUpperCase();
  try { await loadServers(); }
  catch (error) { $('#apiMsg').textContent = error.message; }
}
async function leave(revoke) {
  if (revoke !== false && sessionToken && apiBase) {
    try { await api('/api/auth/logout', { method: 'POST' }); } catch (_) {}
  }
  sessionToken = '';
  sessionStorage.removeItem('titancraft_session');
  localStorage.removeItem('titancraft_demo_session');
  localStorage.removeItem('titancraft_demo_account');
  localStorage.removeItem('titancraft_demo_password_check');
  localStorage.removeItem('titancraft_servers');
  account = null;
  servers = [];
  $('#appShell').classList.add('hidden');
  $('#authScreen').classList.remove('hidden');
  authTab('login');
  render();
}
async function authenticate(endpoint, payload, messageId) {
  try {
    apiBase = normalizeApiBase(apiInput.value);
    localStorage.setItem('titancraft_api_url', apiBase);
    showAuthMessage(messageId, endpoint.endsWith('register') ? 'Creating your account…' : 'Signing in…', false);
    const result = await api(endpoint, { method: 'POST', body: JSON.stringify(payload) });
    sessionToken = result.token;
    sessionStorage.setItem('titancraft_session', sessionToken);
    showAuthMessage(messageId, '', true);
    await enter(result.user);
  } catch (error) { showAuthMessage(messageId, error.message, false); }
}
$('#signupForm').addEventListener('submit', event => {
  event.preventDefault(); event.stopImmediatePropagation();
  authenticate('/api/auth/register', {
    name: $('#signupName').value.trim(), email: $('#signupEmail').value.trim(), password: $('#signupPassword').value
  }, '#signupMessage');
}, true);
$('#loginForm').addEventListener('submit', event => {
  event.preventDefault(); event.stopImmediatePropagation();
  authenticate('/api/auth/login', {
    email: $('#loginEmail').value.trim(), password: $('#loginPassword').value
  }, '#loginMessage');
}, true);
$('#logoutBtn').onclick = () => leave(true);
$('#settingsLogout').onclick = () => leave(true);

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}
function card(server) {
  const status = server.running ? 'ONLINE' : (server.status || 'OFFLINE').toUpperCase();
  return '<article class="server-card" data-id="' + escapeHtml(server.id) + '">' +
    '<div class="server-top"><div class="server-icon">▣</div><span class="pill">' + escapeHtml(status) + '</span></div>' +
    '<h3>' + escapeHtml(server.name) + '</h3>' +
    '<div class="server-meta">' + escapeHtml(server.edition) + ' Edition · ' + escapeHtml(server.version) + '</div>' +
    '<div class="server-foot"><span>' + escapeHtml(server.software) + '</span><span>Manage →</span></div></article>';
}
function render() {
  const html = servers.map(card).join('');
  $('#serverGrid').innerHTML = html;
  $('#allServers').innerHTML = html;
  $('#totalStat').textContent = servers.length;
  $('#onlineStat').textContent = servers.filter(server => server.running).length;
  $('#serverCount').textContent = servers.length;
  $('#emptyState').classList.toggle('hidden', servers.length > 0);
  $('#allEmpty').classList.toggle('hidden', servers.length > 0);
  document.querySelectorAll('.server-card').forEach(node => node.addEventListener('click', () => details(node.dataset.id)));
}
function details(id) {
  const server = servers.find(item => item.id === id);
  if (!server) return;
  const consolePanel = server.edition === 'Java'
    ? '<section style="margin-top:18px"><h3>Java console</h3><form id="serverCommandForm" style="display:flex;gap:8px;flex-wrap:wrap"><input id="serverCommandInput" maxlength="160" placeholder="Enter a server command" autocomplete="off" required style="flex:1;min-width:180px"><button class="button-primary" id="sendServerCommand" type="submit">Send</button></form><pre id="serverCommandOutput" style="white-space:pre-wrap;max-height:110px;overflow:auto;padding:12px;border-radius:10px;background:#10152a;color:#dbe5ff">Command output will appear here.</pre></section>'
    : '<p class="auth-message">Console commands are currently available for Java servers only.</p>';
  $('#detailContent').innerHTML = '<div class="dialog-top"><div><span class="kicker">YOUR SERVER</span><h2>' + escapeHtml(server.name) + '</h2></div><button class="close" id="closeDetail">×</button></div>' +
    '<div class="detail-meta"><b>Edition:</b> ' + escapeHtml(server.edition) + '<br><b>Version:</b> ' + escapeHtml(server.version) + '<br><b>Software:</b> ' + escapeHtml(server.software) + '<br><b>RAM:</b> ' + escapeHtml(server.memoryMb ? (server.memoryMb >= 1024 ? (server.memoryMb / 1024) + ' GB' : server.memoryMb + ' MB') : 'Not reported') + '<br><b>Storage:</b> ' + escapeHtml(server.diskGb ? server.diskGb + ' GB' : 'Not reported') + '<br><b>Status:</b> ' + escapeHtml(server.status || 'unknown') + '</div>' +
    '<div class="detail-actions"><button class="button-secondary" id="startServer" ' + (server.running ? 'disabled' : '') + '>Start</button><button class="button-secondary" id="stopServer" ' + (!server.running ? 'disabled' : '') + '>Stop</button><button class="button-secondary" id="loadServerLogs">Load logs</button><button class="button-primary" id="detailOk">Done</button></div>' +
    '<pre id="serverLogs" style="white-space:pre-wrap;max-height:180px;overflow:auto;padding:12px;border-radius:10px;background:#10152a;color:#dbe5ff">Click “Load logs” to view recent server output.</pre>' + consolePanel +
    '<p class="auth-message" id="serverActionMessage" aria-live="polite"></p>';
  $('#detailDialog').showModal();
  $('#closeDetail').onclick = $('#detailOk').onclick = () => $('#detailDialog').close();
  $('#startServer').onclick = () => serverAction(id, 'start');
  $('#stopServer').onclick = () => serverAction(id, 'stop');
  $('#loadServerLogs').onclick = async () => {
    const output = $('#serverLogs');
    output.textContent = 'Loading recent logs…';
    try { output.textContent = await api('/api/servers/' + encodeURIComponent(id) + '/logs'); }
    catch (error) { output.textContent = error.message; }
  };
  if (server.edition === 'Java') {
    $('#serverCommandForm').addEventListener('submit', async event => {
      event.preventDefault();
      const input = $('#serverCommandInput');
      const button = $('#sendServerCommand');
      const output = $('#serverCommandOutput');
      const command = input.value.trim();
      if (!command) return;
      button.disabled = true;
      output.textContent = 'Sending command…';
      try {
        const result = await api('/api/servers/' + encodeURIComponent(id) + '/command', {
          method: 'POST', body: JSON.stringify({ command })
        });
        output.textContent = result.output || '(No output returned)';
        input.value = '';
      } catch (error) { output.textContent = error.message; }
      finally { button.disabled = false; }
    });
  }
}
async function serverAction(id, action) {
  const message = $('#serverActionMessage');
  message.textContent = action === 'start' ? 'Starting server…' : 'Stopping server…';
  try {
    await api('/api/servers/' + encodeURIComponent(id) + '/' + action, { method: 'POST' });
    await loadServers();
    details(id);
  } catch (error) { message.textContent = error.message; }
}
const createDialog = $('#createDialog');
async function loadResourceLimits() {
  const note = $('#resourceLimits');
  try {
    const limits = await api('/api/limits');
    const ram = $('#memoryMb'); const disk = $('#diskGb');
    ram.replaceChildren();
    for (let mb = limits.minMemoryMb; mb <= limits.maxMemoryMb; mb += 256) {
      const option = document.createElement('option'); option.value = String(mb);
      option.textContent = mb >= 1024 && mb % 1024 === 0 ? (mb / 1024) + ' GB' : mb + ' MB'; ram.append(option);
    }
    if (Number(limits.maxMemoryMb) % 256 !== 0 && limits.maxMemoryMb > 512) { const o=document.createElement('option'); o.value=String(limits.maxMemoryMb); o.textContent=limits.maxMemoryMb+' MB'; ram.append(o); }
    disk.replaceChildren();
    for (let gb = limits.minDiskGb; gb <= limits.maxDiskGb; gb++) { const option=document.createElement('option'); option.value=String(gb); option.textContent=gb+' GB'; disk.append(option); }
    ram.value = String(Math.min(1024, limits.maxMemoryMb)); disk.value = String(Math.min(5, limits.maxDiskGb));
    note.textContent = 'Host limits: ' + limits.minMemoryMb + '–' + limits.maxMemoryMb + ' MB RAM · ' + limits.minDiskGb + '–' + limits.maxDiskGb + ' GB storage.';
  } catch (error) { note.textContent = 'Could not load host resource limits: ' + error.message; }
}
function syncSoftwareOptions() {
  const edition = document.querySelector('input[name=edition]:checked').value;
  const software = $('#software');
  software.disabled = edition === 'Bedrock';
  if (edition === 'Bedrock') software.value = 'Vanilla';
}
document.querySelectorAll('input[name=edition]').forEach(input => input.addEventListener('change', syncSoftwareOptions));
function openCreate() { createDialog.showModal(); syncSoftwareOptions(); void loadResourceLimits(); }
['#newServerBtn', '#newServerBtn2', '#emptyCreate', '#heroCreateBtn'].forEach(selector => $(selector).onclick = openCreate);
$('#createForm').addEventListener('submit', event => {
  event.preventDefault(); event.stopImmediatePropagation();
  const button = event.submitter;
  button.disabled = true;
  const edition = document.querySelector('input[name=edition]:checked').value;
  api('/api/servers', { method: 'POST', body: JSON.stringify({
    name: $('#serverName').value.trim(), edition, version: $('#version').value || 'latest',
    software: edition === 'Bedrock' ? 'Vanilla' : $('#software').value, memoryMb: Number($('#memoryMb').value), diskGb: Number($('#diskGb').value)
  }) }).then(async result => {
    createDialog.close(); event.target.reset(); await loadServers();
    if (result.note) $('#apiMsg').textContent = result.note;
  }).catch(error => { $('#versionSource').textContent = error.message; }).finally(() => { button.disabled = false; });
}, true);
$('#viewAllBtn').onclick = () => switchView('servers');
function switchView(view) {
  ['overview', 'servers', 'settings'].forEach(name => $('#' + name + 'View').classList.toggle('hidden', name !== view));
  document.querySelectorAll('.nav').forEach(node => node.classList.toggle('active', node.dataset.view === view));
  $('#pageName').textContent = view[0].toUpperCase() + view.slice(1);
}
document.querySelectorAll('.nav').forEach(node => node.onclick = () => switchView(node.dataset.view));
$('#apiUrl').value = apiBase;
async function checkHost(url) {
  if (!url) { $('#apiMsg').textContent = 'No TITAN-LINUX host connected.'; return; }
  try {
    const response = await fetch(normalizeApiBase(url) + '/health', { headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    $('#apiMsg').textContent = 'Host API reachable. Sign in with an account registered on this host.';
  } catch (error) { $('#apiMsg').textContent = 'Host API not reachable: ' + error.message; }
}
$('#saveApi').onclick = () => {
  try {
    apiBase = normalizeApiBase($('#apiUrl').value);
    apiInput.value = apiBase;
    localStorage.setItem('titancraft_api_url', apiBase);
    checkHost(apiBase);
  } catch (error) { $('#apiMsg').textContent = error.message; }
};
async function bootstrap() {
  if (sessionToken && apiBase) {
    try { const result = await api('/api/auth/me'); await enter(result.user); return; }
    catch (_) {}
  }
  await leave(false);
}
void bootstrap();

const versionSelect = $('#version');
versionSelect.replaceChildren();
['latest', '1.21.11', '1.21.10', '1.21.8', '1.20.4'].forEach(version => {
  const option = document.createElement('option'); option.value = version; option.textContent = version; versionSelect.append(option);
});
versionSelect.value = 'latest';