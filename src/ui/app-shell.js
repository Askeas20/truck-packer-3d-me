/**
 * @file app-shell.js
 * @description App shell: sidebar, top bar, screen show/hide, SR/EN language toggle, and screen-transition side effects.
 * @module ui/app-shell
 */

const LANG_KEY = 'tp3d_lang';

function getCurrentLang() {
  try {
    const saved = localStorage.getItem(LANG_KEY);
    if (saved === 'sr' || saved === 'en') return saved;
  } catch {}
  return (import.meta.env?.VITE_DEFAULT_LANG || 'sr').toLowerCase() === 'en' ? 'en' : 'sr';
}

function setCurrentLang(lang) {
  const next = lang === 'en' ? 'en' : 'sr';
  try {
    localStorage.setItem(LANG_KEY, next);
  } catch {}
  window.dispatchEvent(new CustomEvent('tp3d:lang-change', { detail: { lang: next } }));
  return next;
}

const I18N_TITLES = {
  sr: {
    packs: { title: 'Planovi utovara', subtitle: 'Biblioteka planova utovara' },
    cases: { title: 'Kutije / Oprema', subtitle: 'Upravljanje inventarom' },
    editor: { title: 'Editor', subtitle: '3D radni prostor' },
    'import-export': { title: 'Uvoz / Izvoz', subtitle: 'Prenos podataka' },
    updates: { title: 'Novosti', subtitle: 'Verifikovane izmene' },
    roadmap: { title: 'Plan razvoja', subtitle: 'Objavljeni planovi' },
  },
  en: {
    packs: { title: 'Load Plans', subtitle: 'Load plan library' },
    cases: { title: 'Cases', subtitle: 'Inventory management' },
    editor: { title: 'Editor', subtitle: '3D workspace' },
    'import-export': { title: 'Import / Export', subtitle: 'Transfer workspace data' },
    updates: { title: 'Release Notes', subtitle: 'Verified product changes' },
    roadmap: { title: 'Roadmap', subtitle: 'Published product plans' },
  },
};

export function createAppShell({
  StateStore,
  PackLibrary,
  Utils,
  Router = null,
  beforeNavigate = null,
}) {
  const AppShell = (() => {
    const appRoot = document.getElementById('app');
    const sidebar = document.getElementById('sidebar');
    const btnSidebar = document.getElementById('btn-sidebar');
    const topbarTitle = document.getElementById('topbar-title');
    const topbarSubtitle = document.getElementById('topbar-subtitle');
    const contentRoot = document.querySelector('.content');
    const navButtons = Array.from(document.querySelectorAll('[data-nav]'));
    const toastContainer = document.getElementById('toast-container');

    let lang = getCurrentLang();
    let langBtn = null;

    function mountLangToggle() {
      if (document.getElementById('tp3d-lang-toggle')) {
        langBtn = document.getElementById('tp3d-lang-toggle');
        return;
      }
      const header =
        topbarTitle?.closest('.topbar, header, .app-header') ||
        topbarTitle?.parentElement?.parentElement;
      if (!header) return;

      langBtn = document.createElement('button');
      langBtn.id = 'tp3d-lang-toggle';
      langBtn.type = 'button';
      langBtn.className = 'btn btn-sm';
      langBtn.style.marginLeft = 'auto';
      langBtn.style.flexShrink = '0';
      langBtn.setAttribute('aria-label', 'Promeni jezik / Switch language');
      updateLangBtnLabel();

      langBtn.addEventListener('click', () => {
        lang = setCurrentLang(lang === 'sr' ? 'en' : 'sr');
        updateLangBtnLabel();
        renderShell();
      });

      header.appendChild(langBtn);
    }

    function updateLangBtnLabel() {
      if (!langBtn) return;
      langBtn.textContent = lang === 'sr' ? '🇷🇸 SR' : '🇬🇧 EN';
      langBtn.title = lang === 'sr' ? 'Prebaci na engleski (EN)' : 'Switch to Serbian (SR)';
    }

    function syncSidebarState() {
      const mobile = window.matchMedia('(max-width: 899px)').matches;
      const open = mobile ? sidebar.classList.contains('open') : !appRoot.classList.contains('sidebar-collapsed');
      btnSidebar.setAttribute('aria-expanded', String(open));
    }

    function toggleSidebar() {
      const isMobile = window.matchMedia('(max-width: 899px)').matches;
      if (isMobile) {
        sidebar.classList.toggle('open');
      } else {
        appRoot.classList.toggle('sidebar-collapsed');
      }
      syncSidebarState();
      if (isMobile && sidebar.classList.contains('open')) {
        const firstNav = sidebar.querySelector('[data-nav]');
        if (firstNav instanceof HTMLElement) firstNav.focus();
      } else if (sidebar.contains(document.activeElement)) {
        btnSidebar.focus();
      }
    }

    function initShell() {
      btnSidebar.addEventListener('click', toggleSidebar);
      window.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || event.defaultPrevented || !sidebar.classList.contains('open') ||
            document.body.classList.contains('tp3d-shared-modal-lock')) return;
        sidebar.classList.remove('open');
        syncSidebarState();
        btnSidebar.focus();
        event.preventDefault();
      });
      navButtons.forEach(btn => {
        btn.addEventListener('click', () => {
          const target = btn.getAttribute('data-nav');
          navigate(target);
          if (window.matchMedia('(max-width: 899px)').matches) {
            sidebar.classList.remove('open');
          }
          syncSidebarState();
        });
      });

      window.addEventListener('resize', () => {
        if (!window.matchMedia('(max-width: 899px)').matches) {
          sidebar.classList.remove('open');
        }
        syncSidebarState();
        placeToastContainer(StateStore.get('currentScreen'));
      });
      window.addEventListener('tp3d-modal-ownership-change', () =>
        placeToastContainer(StateStore.get('currentScreen')));
      window.addEventListener('tp3d:lang-change', event => {
        const next = event?.detail?.lang;
        if (next === 'sr' || next === 'en') {
          lang = next;
          updateLangBtnLabel();
          renderShell();
        }
      });

      mountLangToggle();
      syncSidebarState();
      PackLibrary.loadPacksFromPocketBase?.().then(() => {
        renderShell();
        if (typeof StateStore?.notify === 'function') StateStore.notify();
      });
    }

    function navigate(screenKey, { fromRoute = false } = {}) {
      if (!fromRoute) Router?.setScreen(screenKey);
      const previousScreen = StateStore.get('currentScreen');
      if (fromRoute && previousScreen === screenKey) return;
      try {
        if (beforeNavigate && previousScreen !== screenKey) beforeNavigate(previousScreen, screenKey);
      } catch (err) {
        console.warn('[AppShell] Before-navigation hook failed', err);
      }
      StateStore.set({ currentScreen: screenKey }, { skipHistory: true });
      if (previousScreen !== 'editor' && screenKey === 'editor') StateStore.resetHistory();
    }

    function placeToastContainer(screen) {
      if (!toastContainer) return;
      const canvasWrap = document.querySelector('.canvas-wrap');
      const isMobile = window.matchMedia('(max-width: 899px)').matches;
      const modalActive = document.body.classList.contains('tp3d-shared-modal-lock');
      const targetParent = screen === 'editor' && canvasWrap && !isMobile && !modalActive
        ? canvasWrap : document.body;
      if (toastContainer.parentElement !== targetParent) targetParent.appendChild(toastContainer);
    }

    function renderShell() {
      const screen = StateStore.get('currentScreen');
      const titles = I18N_TITLES[lang] || I18N_TITLES.sr;

      navButtons.forEach(btn => {
        const active = btn.getAttribute('data-nav') === screen;
        btn.classList.toggle('active', active);
        if (active) btn.setAttribute('aria-current', 'page');
        else btn.removeAttribute('aria-current');
      });
      placeToastContainer(screen);
      document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
      const el = document.getElementById(`screen-${screen}`);
      if (el) {
        el.classList.add('active');
        if (
          screen === 'editor' &&
          window.TruckPackerApp &&
          window.TruckPackerApp.EditorUI &&
          typeof window.TruckPackerApp.EditorUI.onActivated === 'function'
        ) {
          window.requestAnimationFrame(() => {
            window.requestAnimationFrame(() => {
              try {
                window.TruckPackerApp.EditorUI.onActivated();
              } catch (err) {
                console.warn('[AppShell] Editor activation hook failed', err);
              }
            });
          });
        }
      }
      if (contentRoot) contentRoot.classList.toggle('editor-mode', screen === 'editor');

      const isMobile = window.matchMedia('(max-width: 899px)').matches;

      if (screen === 'editor') {
        if (isMobile) {
          appRoot.classList.remove('sidebar-collapsed');
          sidebar.classList.remove('open');
        } else {
          appRoot.classList.add('sidebar-collapsed');
          sidebar.classList.remove('open');
        }
        syncSidebarState();
        const editorLeft = document.getElementById('editor-left');
        const editorRight = document.getElementById('editor-right');
        editorLeft && editorLeft.classList.remove('hidden');
        editorRight && editorRight.classList.remove('hidden');
        const pack = PackLibrary.getById(StateStore.get('currentPackId'));
        topbarTitle.textContent = pack ? pack.title || titles.editor.title : titles.editor.title;
        topbarSubtitle.textContent = pack
          ? `${lang === 'sr' ? 'Izmenjeno' : 'Edited'} ${Utils.formatRelativeTime(pack.lastEdited)}`
          : titles.editor.subtitle;
        return;
      }

      if (!isMobile) appRoot.classList.remove('sidebar-collapsed');
      syncSidebarState();

      const meta = titles[screen] || { title: 'Truck Packer 3D', subtitle: '' };
      topbarTitle.textContent = meta.title;
      topbarSubtitle.textContent = meta.subtitle;
    }

    return { init: initShell, navigate, renderShell };
  })();

  return AppShell;
}
// ============================================================================
// Automatski prevodilac celog UI-ja (SR / EN)
// ============================================================================
const TP3D_DICT = {
  // Levi meni
  'Load Plans': 'Planovi utovara',
  'Cases': 'Kutije / Oprema',
  'Editor': 'Editor',
  'Import / Export': 'Uvoz / Izvoz',
  'Release Notes': 'Novosti',
  'Roadmap': 'Plan razvoja',
  // Load Plans ekran
  'Create load plans, duplicate, export, and open in the editor.':
    'Kreirajte planove utovara, duplirajte, izvezite i otvorite u editoru.',
  'Search load plans...': 'Pretraži planove utovara...',
  'Folders': 'Folderi',
  'New Load Plan': 'Novi plan utovara',
  'No load plans yet': 'Još nema planova utovara',
  'Create your first load plan to start planning.':
    'Kreirajte prvi plan utovara da biste započeli planiranje.',
  'Duplicate': 'Dupliraj',
  'Delete': 'Obriši',
  'Open': 'Otvori',
  'Rename': 'Preimenuj',
  'Export': 'Izvezi',
  'Import': 'Uvezi',
  'Save': 'Sačuvaj',
  'Cancel': 'Otkaži',
  'Close': 'Zatvori',
  'Edit': 'Izmeni',
  // Cases ekran
  'New Case': 'Nova kutija',
  'Search cases...': 'Pretraži kutije...',
  'Dimensions': 'Dimenzije',
  'Weight': 'Težina',
  'Length': 'Dužina',
  'Width': 'Širina',
  'Height': 'Visina',
  'Category': 'Kategorija',
  'Notes': 'Napomene',
  'Stackable': 'Može se slagati',
  'Floor Only': 'Samo na pod',
  'Stack Same Only': 'Samo na iste kutije',
  // Editor / general
  'AutoPack': 'Auto-pakovanje',
  'Unpack All': 'Raspakuj sve',
  'Settings': 'Podešavanja',
  'Preferences': 'Podešavanja',
  'Sign out': 'Odjavi se',
};

const TP3D_REVERSE = Object.fromEntries(
  Object.entries(TP3D_DICT).map(([en, sr]) => [sr, en])
);

function translateNode(root, lang) {
  if (!root) return;
  const dict = lang === 'sr' ? TP3D_DICT : TP3D_REVERSE;

  // 1. Tekstualni čvorovi
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    const trimmed = node.nodeValue.trim();
    if (!trimmed) continue;
    if (dict[trimmed]) {
      node.nodeValue = node.nodeValue.replace(trimmed, dict[trimmed]);
    }
  }

  // 2. Placeholder-i na input poljima
  root.querySelectorAll('input[placeholder], textarea[placeholder]').forEach(el => {
    const ph = el.getAttribute('placeholder')?.trim();
    if (ph && dict[ph]) el.setAttribute('placeholder', dict[ph]);
  });
}

function getLangSafe() {
  try {
    return localStorage.getItem('tp3d_lang') === 'en' ? 'en' : 'sr';
  } catch {
    return 'sr';
  }
}

if (typeof window !== 'undefined') {
  const run = () => translateNode(document.body, getLangSafe());

  // Prevedi pri svakom startu i promeni jezika
  window.addEventListener('DOMContentLoaded', run);
  window.addEventListener('tp3d:lang-change', run);

  // Automatski prevedi i kad se promene ekrani ili otvore modali
  const observer = new MutationObserver(() => {
    clearTimeout(window.__tp3dI18nTimer);
    window.__tp3dI18nTimer = setTimeout(run, 80);
  });
  window.addEventListener('DOMContentLoaded', () => {
    observer.observe(document.body, { childList: true, subtree: true });
    setTimeout(run, 400);
  });
}
