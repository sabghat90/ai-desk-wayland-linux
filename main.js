const {
  app,
  BaseWindow,
  Menu,
  Tray,
  WebContentsView,
  dialog,
  ipcMain,
  nativeImage,
  powerSaveBlocker,
  screen,
  session,
  shell,
} = require('electron');
const fs = require('fs');
const path = require('path');

const AI_APPS = {
  chatgpt: { label: 'ChatGPT', url: 'https://chatgpt.com/' },
  gemini: { label: 'Gemini', url: 'https://gemini.google.com/' },
  claude: { label: 'Claude', url: 'https://claude.ai/' },
};

const ICON_PATH = path.join(__dirname, 'assets', 'icon.png');
const STATE_PATH = path.join(app.getPath('userData'), 'window-state.json');

if (process.platform === 'linux') {
  if (process.env.WAYLAND_DISPLAY || process.env.XDG_SESSION_TYPE === 'wayland') {
    app.commandLine.appendSwitch('ozone-platform-hint', 'auto');
  }
  app.commandLine.appendSwitch('enable-features', 'WebRTCPipeWireCapturer');
  app.commandLine.appendSwitch('enable-webrtc-pipewire-capturer');
}

const ALLOWED_HOST_SUFFIXES = [
  'chatgpt.com',
  'openai.com',
  'auth0.com',
  'google.com',
  'googleapis.com',
  'gstatic.com',
  'claude.ai',
  'anthropic.com',
];
const ALLOWED_PERMISSIONS = new Set([
  'media',
  'notifications',
  'clipboard-read',
  'clipboard-sanitized-write',
  'fullscreen',
  'openExternal',
]);

const TITLEBAR_HEIGHT = 38;
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 2.5;
const ZOOM_STEP = 0.1;

let mainWindow = null;
let titlebarView = null;
let appView = null;
const tabViews = new Map();
const tabHibernateTimers = new Map();
const tabLastUrls = new Map();
const TAB_HIBERNATE_MS = 10 * 60 * 1000;
let tray = null;
let isQuitting = false;
let activeApp = 'chatgpt';
let alwaysOnTop = false;
let keepAwake = false;
let zoomFactor = 1.0;
let sleepBlockerId = null;

function isAllowedUrl(urlString) {
  if (!urlString) return false;
  try {
    const parsed = new URL(urlString);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    return ALLOWED_HOST_SUFFIXES.some((s) => host === s || host.endsWith('.' + s));
  } catch {
    return false;
  }
}

function loadState() {
  try {
    const d = JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'));
    const z = Number(d.zoomFactor);
    return {
      width: Number(d.width) || 1240,
      height: Number(d.height) || 820,
      x: typeof d.x === 'number' ? d.x : undefined,
      y: typeof d.y === 'number' ? d.y : undefined,
      maximized: Boolean(d.maximized),
      activeApp: AI_APPS[d.activeApp] ? d.activeApp : 'chatgpt',
      alwaysOnTop: Boolean(d.alwaysOnTop),
      keepAwake: Boolean(d.keepAwake),
      zoomFactor: Number.isFinite(z) ? Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z)) : 1.0,
    };
  } catch {
    return { width: 1240, height: 820, maximized: false, activeApp: 'chatgpt', alwaysOnTop: false, keepAwake: false, zoomFactor: 1.0 };
  }
}

function saveState() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    const bounds = mainWindow.getNormalBounds();
    fs.mkdirSync(path.dirname(STATE_PATH), { recursive: true });
    fs.writeFileSync(STATE_PATH, JSON.stringify({ ...bounds, maximized: mainWindow.isMaximized(), activeApp, alwaysOnTop, keepAwake, zoomFactor: Math.round(zoomFactor * 100) / 100 }, null, 2));
  } catch (err) {
    console.error('[ai-desk-wayland] saveState failed:', err.message);
  }
}

function setKeepAwake(enabled) {
  keepAwake = Boolean(enabled);
  if (keepAwake) {
    if (sleepBlockerId === null || !powerSaveBlocker.isStarted(sleepBlockerId)) sleepBlockerId = powerSaveBlocker.start('prevent-display-sleep');
  } else if (sleepBlockerId !== null) {
    if (powerSaveBlocker.isStarted(sleepBlockerId)) powerSaveBlocker.stop(sleepBlockerId);
    sleepBlockerId = null;
  }
  saveState(); buildAppMenu(); updateTrayMenu();
}

function setAlwaysOnTop(enabled) {
  alwaysOnTop = Boolean(enabled);
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setAlwaysOnTop(alwaysOnTop);
  saveState(); sendTitlebarState(); buildAppMenu(); updateTrayMenu();
}

function createTabView(key) {
  const view = new WebContentsView({
    webPreferences: { partition: 'persist:ai-desk', contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: true, backgroundThrottling: true },
  });
  view.webContents.on('did-finish-load', () => { view.webContents.setZoomFactor(zoomFactor); if (view === appView) { scheduleLayout(); sendTitlebarState(); } });
  view.webContents.on('did-navigate', () => { if (view === appView) sendTitlebarState(); });
  view.webContents.on('did-navigate-in-page', () => { if (view === appView) sendTitlebarState(); });
  view.webContents.on('before-input-event', (e, i) => {
    if (i.type !== 'keyDown' || (!i.control && !i.meta)) return;
    if (i.key === '=' || i.key === '+') { e.preventDefault(); applyZoom(zoomFactor + ZOOM_STEP); }
    else if (i.key === '-') { e.preventDefault(); applyZoom(zoomFactor - ZOOM_STEP); }
    else if (i.key === '0') { e.preventDefault(); applyZoom(1.0); }
    else if (/^[1-9]$/.test(i.key)) { const keys = Object.keys(AI_APPS); const target = keys[Number(i.key) - 1]; if (target) { e.preventDefault(); switchAiApp(target); } }
  });
  view.webContents.setUserAgent(view.webContents.getUserAgent().replace(/\sElectron\/[^\s]+/i, '').replace(/\sai-desk-wayland\/[^\s]+/i, '').trim());
  view.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedUrl(url)) {
      if (/(accounts\.google\.com|auth0\.com|\/oauth|\/signin|\/login)/i.test(url)) {
        return { action: 'allow' };
      }
      const matchTab = /chatgpt\.com/i.test(url) ? 'chatgpt'
        : /gemini\.google\.com/i.test(url) ? 'gemini'
        : /claude\.ai/i.test(url) ? 'claude'
        : null;
      if (matchTab) {
        switchAiApp(matchTab);
        const tv = tabViews.get(matchTab);
        if (tv && !tv.webContents.isDestroyed()) tv.webContents.loadURL(url);
      } else {
        view.webContents.loadURL(url);
      }
      return { action: 'deny' };
    }
    shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });
  mainWindow.contentView.addChildView(view);
  tabViews.set(key, view);
  view.webContents.loadURL(tabLastUrls.get(key) || AI_APPS[key].url);
  return view;
}

function clearHibernateTimer(key) {
  const t = tabHibernateTimers.get(key);
  if (t) { clearTimeout(t); tabHibernateTimers.delete(key); }
}

function hibernateTab(key) {
  clearHibernateTimer(key);
  if (key === activeApp) return;
  const view = tabViews.get(key);
  if (!view) return;
  tabViews.delete(key);
  try {
    if (!view.webContents.isDestroyed()) {
      const currentUrl = view.webContents.getURL();
      if (currentUrl && isAllowedUrl(currentUrl)) tabLastUrls.set(key, currentUrl);
    }
  } catch {}
  try { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.contentView.removeChildView(view); } catch {}
  try { if (!view.webContents.isDestroyed()) view.webContents.close(); } catch {}
}

function showTabView(key) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  clearHibernateTimer(key);
  const view = tabViews.has(key) ? tabViews.get(key) : createTabView(key);
  appView = view;
  for (const [k, v] of tabViews.entries()) {
    if (v && !v.webContents.isDestroyed()) v.setVisible(k === key);
    if (k !== key && !tabHibernateTimers.has(k)) {
      tabHibernateTimers.set(k, setTimeout(() => hibernateTab(k), TAB_HIBERNATE_MS));
    }
  }
  scheduleLayout();
}

function switchAiApp(key) {
  if (!AI_APPS[key]) return;
  activeApp = key;
  showTabView(key);
  saveState(); sendTitlebarState(); buildAppMenu(); updateTrayMenu();
}

function applyZoom(nextZoom) {
  zoomFactor = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(nextZoom * 100) / 100));
  for (const v of tabViews.values()) {
    if (v && !v.webContents.isDestroyed()) v.webContents.setZoomFactor(zoomFactor);
  }
  saveState();
}

async function clearCacheAndReset() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const res = await dialog.showMessageBox(mainWindow, {
    type: 'warning', buttons: ['Cancel', 'Clear & Reload'], defaultId: 0, cancelId: 0,
    title: 'Clear Cache & Sign Out', message: 'Reset AI Desk session and cached data?',
  });
  if (res.response !== 1) return;
  const s = session.fromPartition('persist:ai-desk');
  await s.clearStorageData({ storages: ['cookies', 'localstorage', 'serviceworkers', 'cachestorage', 'indexeddb'] });
  await s.clearCache();
  if (appView && !appView.webContents.isDestroyed()) appView.webContents.loadURL(AI_APPS[activeApp].url);
}

function sendTitlebarState() {
  if (!titlebarView || titlebarView.webContents.isDestroyed()) return;
  const nav = appView && !appView.webContents.isDestroyed() ? appView.webContents.navigationHistory : null;
  titlebarView.webContents.send('window:state', {
    canGoBack: nav ? nav.canGoBack() : false,
    canGoForward: nav ? nav.canGoForward() : false,
    activeApp,
    alwaysOnTop,
  });
}

function buildAppMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([{
    label: 'AI Desk',
    submenu: [
      ...Object.entries(AI_APPS).map(([k, v]) => ({ label: v.label, type: 'radio', checked: activeApp === k, click: () => switchAiApp(k) })),
      { type: 'separator' },
      { label: 'Always on top', type: 'checkbox', checked: alwaysOnTop, click: (i) => setAlwaysOnTop(i.checked) },
      { label: 'Keep screen awake', type: 'checkbox', checked: keepAwake, click: (i) => setKeepAwake(i.checked) },
      { type: 'separator' },
      { label: 'Zoom In', accelerator: 'CmdOrCtrl+=', click: () => applyZoom(zoomFactor + ZOOM_STEP) },
      { label: 'Zoom Out', accelerator: 'CmdOrCtrl+-', click: () => applyZoom(zoomFactor - ZOOM_STEP) },
      { label: 'Reset Zoom', accelerator: 'CmdOrCtrl+0', click: () => applyZoom(1.0) },
      { type: 'separator' },
      { label: 'Clear Cache & Sign Out...', click: clearCacheAndReset },
      { label: 'Reload', accelerator: 'CmdOrCtrl+R', click: () => appView && appView.webContents.reload() },
      { label: 'Quit', accelerator: 'CmdOrCtrl+Q', click: () => { isQuitting = true; app.quit(); } },
    ],
  }, { role: 'editMenu' }, { role: 'windowMenu' }]));
}

function updateTrayMenu() {
  if (!tray) return;
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Show AI Desk', click: () => mainWindow && (mainWindow.show(), mainWindow.focus()) },
    { label: 'Switch Assistant', submenu: Object.entries(AI_APPS).map(([k, v]) => ({ label: v.label, type: 'radio', checked: activeApp === k, click: () => switchAiApp(k) })) },
    { type: 'separator' },
    { label: 'Always on top', type: 'checkbox', checked: alwaysOnTop, click: (i) => setAlwaysOnTop(i.checked) },
    { label: 'Keep screen awake', type: 'checkbox', checked: keepAwake, click: (i) => setKeepAwake(i.checked) },
    { type: 'separator' },
    { label: 'Reload', click: () => appView && appView.webContents.reload() },
    { label: 'Clear Cache & Sign Out...', click: clearCacheAndReset },
    { type: 'separator' },
    { label: 'Quit', click: () => { isQuitting = true; app.quit(); } },
  ]));
}

function createTray() {
  try {
    tray = new Tray(nativeImage.createFromPath(ICON_PATH).resize({ width: 24, height: 24 }));
    tray.setToolTip('AI Desk');
    tray.on('click', () => mainWindow && (mainWindow.isVisible() ? mainWindow.hide() : (mainWindow.show(), mainWindow.focus())));
    updateTrayMenu();
  } catch (err) {
    console.warn('[ai-desk-wayland] Tray unavailable:', err.message);
  }
}

function layoutViews() {
  if (!mainWindow || mainWindow.isDestroyed() || !titlebarView || !appView) return;
  const { width, height } = mainWindow.getContentBounds();
  titlebarView.setBounds({ x: 0, y: 0, width: Math.max(0, width), height: TITLEBAR_HEIGHT });
  appView.setBounds({ x: 0, y: TITLEBAR_HEIGHT, width: Math.max(0, width), height: Math.max(0, height - TITLEBAR_HEIGHT) });
}
const scheduleLayout = () => { layoutViews(); setTimeout(layoutViews, 50); setTimeout(layoutViews, 150); };

function clampToWorkArea(state) {
  const wa = screen.getPrimaryDisplay().workArea;
  const width = Math.min(state.width, wa.width);
  const height = Math.min(state.height, wa.height);
  const x = (typeof state.x === 'number' && state.x >= wa.x && state.x + width <= wa.x + wa.width) ? state.x : wa.x + Math.round((wa.width - width) / 2);
  const y = (typeof state.y === 'number' && state.y >= wa.y && state.y + height <= wa.y + wa.height) ? state.y : wa.y + Math.round((wa.height - height) / 2);
  return { ...state, width, height, x, y };
}

function createMainWindow() {
  const state = clampToWorkArea(loadState());
  activeApp = state.activeApp; alwaysOnTop = state.alwaysOnTop; keepAwake = state.keepAwake; zoomFactor = state.zoomFactor;

  const aiSession = session.fromPartition('persist:ai-desk');
  aiSession.setPermissionCheckHandler((_wc, p, o) => ALLOWED_PERMISSIONS.has(p) && (!o || isAllowedUrl(o)));
  aiSession.setPermissionRequestHandler((wc, p, cb, d) => {
    const o = d?.requestingUrl || wc?.getURL() || '';
    cb(ALLOWED_PERMISSIONS.has(p) && (!o || isAllowedUrl(o)));
  });

  mainWindow = new BaseWindow({ width: state.width, height: state.height, x: state.x, y: state.y, minWidth: 720, minHeight: 540, title: 'AI Desk', icon: ICON_PATH, backgroundColor: '#171717', frame: false });
  if (alwaysOnTop) mainWindow.setAlwaysOnTop(true);
  if (keepAwake) sleepBlockerId = powerSaveBlocker.start('prevent-display-sleep');

  titlebarView = new WebContentsView({ webPreferences: { contextIsolation: true, nodeIntegration: false, preload: path.join(__dirname, 'titlebar-preload.js') } });
  mainWindow.contentView.addChildView(titlebarView);
  showTabView(activeApp);
  titlebarView.webContents.loadFile(path.join(__dirname, 'titlebar.html'));

  ['window:minimize', 'window:toggle-maximize', 'window:close', 'window:toggle-always-on-top', 'nav:back', 'nav:forward', 'nav:reload', 'nav:open-external', 'ai:switch'].forEach((c) => ipcMain.removeAllListeners(c));
  ipcMain.on('window:minimize', () => mainWindow && !mainWindow.isDestroyed() && mainWindow.minimize());
  ipcMain.on('window:toggle-maximize', () => mainWindow && !mainWindow.isDestroyed() && (mainWindow.isMaximized() ? mainWindow.unmaximize() : mainWindow.maximize()));
  ipcMain.on('window:close', () => mainWindow && !mainWindow.isDestroyed() && mainWindow.close());
  ipcMain.on('window:toggle-always-on-top', () => setAlwaysOnTop(!alwaysOnTop));
  ipcMain.on('nav:back', () => appView && appView.webContents.navigationHistory.canGoBack() && appView.webContents.navigationHistory.goBack());
  ipcMain.on('nav:forward', () => appView && appView.webContents.navigationHistory.canGoForward() && appView.webContents.navigationHistory.goForward());
  ipcMain.on('nav:reload', () => appView && appView.webContents.reload());
  ipcMain.on('nav:open-external', () => { const u = appView && !appView.webContents.isDestroyed() ? appView.webContents.getURL() : ''; if (u && /^https?:\/\//i.test(u)) shell.openExternal(u).catch(() => {}); });
  ipcMain.on('ai:switch', (_e, k) => switchAiApp(k));

  const sendMaxState = () => titlebarView && !titlebarView.webContents.isDestroyed() && mainWindow && !mainWindow.isDestroyed() && titlebarView.webContents.send('window:maximized', mainWindow.isMaximized());
  ['maximize', 'unmaximize'].forEach((ev) => mainWindow.on(ev, () => { scheduleLayout(); sendMaxState(); }));
  ['restore', 'show', 'enter-full-screen', 'leave-full-screen'].forEach((ev) => mainWindow.on(ev, scheduleLayout));
  ['resize', 'resized'].forEach((ev) => mainWindow.on(ev, () => { scheduleLayout(); saveState(); }));
  mainWindow.on('move', saveState);
  mainWindow.once('ready-to-show', scheduleLayout);
  mainWindow.on('close', (e) => { saveState(); if (!isQuitting && tray) { e.preventDefault(); mainWindow.hide(); } });

  titlebarView.webContents.once('did-finish-load', () => { scheduleLayout(); sendMaxState(); sendTitlebarState(); });

  if (state.maximized) mainWindow.maximize();
  buildAppMenu(); createTray();
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => mainWindow && (mainWindow.isMinimized() && mainWindow.restore(), mainWindow.show(), mainWindow.focus()));
  app.whenReady().then(() => { app.setAppUserModelId('local.ai-desk-wayland'); createMainWindow(); });
  app.on('before-quit', () => { isQuitting = true; saveState(); if (sleepBlockerId !== null && powerSaveBlocker.isStarted(sleepBlockerId)) powerSaveBlocker.stop(sleepBlockerId); });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}
