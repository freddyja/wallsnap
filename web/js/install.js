// WallSnap Install button.
// - Chromium (Android/desktop): uses the saved beforeinstallprompt event.
// - iPhone/iPad Safari and other browsers without the prompt: shows a small sheet with "Add to Home Screen" steps.
// - Hidden when WallSnap is already running as an installed app (standalone).

export function isStandalone(win = window) {
  try {
    if (win.matchMedia && (win.matchMedia('(display-mode: standalone)').matches || win.matchMedia('(display-mode: fullscreen)').matches || win.matchMedia('(display-mode: minimal-ui)').matches)) return true;
  } catch { /* ignore */ }
  return win.navigator && win.navigator.standalone === true;
}

export function detectPlatform(ua = navigator.userAgent, nav = navigator) {
  const iOS = /iPhone|iPad|iPod/i.test(ua) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1);
  const android = /Android/i.test(ua);
  const crios = /CriOS/i.test(ua);
  const fxios = /FxiOS/i.test(ua);
  return { iOS, android, iOSChrome: iOS && crios, iOSFirefox: iOS && fxios };
}

export function installSteps(platform) {
  if (platform.iOS) {
    const browser = platform.iOSChrome ? 'Chrome' : platform.iOSFirefox ? 'Firefox' : 'Safari';
    const where = platform.iOSChrome || platform.iOSFirefox
      ? 'Tap the Share button (square with an arrow) in the address bar.'
      : 'Tap the Share button (square with an arrow) at the bottom of Safari.';
    return {
      title: 'Add WallSnap to your Home Screen',
      intro: 'On iPhone and iPad, ' + browser + ' installs web apps from the Share menu:',
      steps: [where, 'Scroll down and tap "Add to Home Screen".', 'Tap "Add". WallSnap appears on your Home Screen like an app.'],
    };
  }
  if (platform.android) {
    return {
      title: 'Install WallSnap',
      intro: 'Install WallSnap from your browser menu:',
      steps: ['Tap the three-dot menu at the top right of Chrome.', 'Tap "Install app" or "Add to Home screen".', 'Confirm. WallSnap appears on your Home Screen.'],
    };
  }
  return {
    title: 'Install WallSnap',
    intro: 'Install WallSnap from your browser:',
    steps: ['Look for the install icon at the right end of the address bar.', 'Or open the browser menu and choose "Install WallSnap" or "Save and share > Install".', 'Confirm to install.'],
  };
}

export function createInstaller({ button, sheet, sheetBody, win = window }) {
  let deferred = null;
  let installed = isStandalone(win);

  function refresh() {
    button.hidden = installed;
  }

  function renderSheet() {
    const info = installSteps(detectPlatform(win.navigator.userAgent, win.navigator));
    sheetBody.innerHTML = '';
    const h = document.createElement('h3');
    h.id = 'install-sheet-title';
    h.textContent = info.title;
    const p = document.createElement('p');
    p.textContent = info.intro;
    const ol = document.createElement('ol');
    ol.className = 'install-steps';
    for (const s of info.steps) {
      const li = document.createElement('li');
      li.textContent = s;
      ol.appendChild(li);
    }
    sheetBody.append(h, p, ol);
  }

  function openSheet() {
    renderSheet();
    sheet.hidden = false;
    const close = sheet.querySelector('[data-close-sheet]');
    if (close) close.focus();
  }

  function closeSheet() {
    sheet.hidden = true;
    button.focus();
  }

  async function onClick() {
    if (deferred) {
      const ev = deferred;
      deferred = null;
      try {
        ev.prompt();
        const choice = await ev.userChoice;
        if (choice && choice.outcome === 'accepted') {
          installed = true;
          refresh();
        }
      } catch { /* ignore */ }
      return;
    }
    openSheet();
  }

  win.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e;
  });
  win.addEventListener('appinstalled', () => {
    installed = true;
    deferred = null;
    refresh();
  });
  button.addEventListener('click', onClick);
  sheet.querySelectorAll('[data-close-sheet]').forEach((el) => el.addEventListener('click', closeSheet));
  sheet.addEventListener('click', (e) => { if (e.target === sheet) closeSheet(); });
  win.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !sheet.hidden) closeSheet(); });
  refresh();

  return { openSheet, closeSheet, get hasPrompt() { return !!deferred; }, get installed() { return installed; } };
}
