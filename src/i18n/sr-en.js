/**
 * Lightweight SR / EN internationalization helper for Truck Packer 3D (vanilla JS).
 * Default language: Serbian ('sr'). Persisted in localStorage['tp3d_lang'].
 */

const STORAGE_KEY = 'tp3d_lang';

export const TRANSLATIONS = {
  sr: {
    'nav.packs': 'Planovi utovara',
    'nav.cases': 'Kutije / Kejsovi',
    'nav.editor': '3D Editor',
    'nav.updates': 'Novosti',
    'nav.roadmap': 'Plan razvoja',
    'actions.newPack': 'Novi plan utovara',
    'actions.newCase': 'Nova kutija',
    'actions.save': 'Sačuvaj',
    'actions.cancel': 'Otkaži',
    'actions.delete': 'Obriši',
    'actions.export': 'Izvezi',
    'actions.import': 'Uvezi',
    'actions.autoPack': 'AutoPack',
    'actions.unpack': 'Raspakuj',
    'rules.title': 'Pravila rukovanja i slaganja',
    'rules.noStackOnTop': 'Ne stavljaj ništa odozgo',
    'rules.floorOnly': 'Samo na pod (ne sme na drugu kutiju)',
    'rules.stackSameOnly': 'Slaganje samo na istu kutiju',
    'rules.isPallet': 'Paleta (osnova)',
    'rules.maxStackCount': 'Maks. kutija odozgo',
    'rules.orientation': 'Orijentacija',
    'rules.priority': 'Prioritet utovara',
    'lang.toggle': 'EN',
  },
  en: {
    'nav.packs': 'Load Plans',
    'nav.cases': 'Cases',
    'nav.editor': '3D Editor',
    'nav.updates': 'Product Updates',
    'nav.roadmap': 'Roadmap',
    'actions.newPack': 'New Load Plan',
    'actions.newCase': 'New Case',
    'actions.save': 'Save',
    'actions.cancel': 'Cancel',
    'actions.delete': 'Delete',
    'actions.export': 'Export',
    'actions.import': 'Import',
    'actions.autoPack': 'AutoPack',
    'actions.unpack': 'Unpack',
    'rules.title': 'Handling & Stacking Rules',
    'rules.noStackOnTop': 'No top load',
    'rules.floorOnly': 'Floor only (cannot sit on other cases)',
    'rules.stackSameOnly': 'Stack same case type only',
    'rules.isPallet': 'Pallet base',
    'rules.maxStackCount': 'Max stacked on top',
    'rules.orientation': 'Orientation',
    'rules.priority': 'Load priority',
    'lang.toggle': 'SR',
  },
};

const AUTO_DICT_SR = {
  'Load Plans': 'Planovi utovara',
  'Cases': 'Kutije / Kejsovi',
  'Editor': 'Editor',
  'Import / Export': 'Uvoz / Izvoz',
  'Release Notes': 'Novosti',
  'Roadmap': 'Plan razvoja',
  'Create load plans, duplicate, export, and open in the editor.':
    'Kreirajte planove utovara, duplirajte, izvezite i otvorite u editoru.',
  'Search load plans...': 'Pretraži planove utovara...',
  'Search cases...': 'Pretraži kutije...',
  'Folders': 'Folderi',
  'New Load Plan': 'Novi plan utovara',
  'New Case': 'Nova kutija',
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
  'AutoPack': 'Auto-pakovanje',
  'Unpack All': 'Raspakuj sve',
  'Settings': 'Podešavanja',
  'Preferences': 'Podešavanja',
  'Sign out': 'Odjavi se',
};

const AUTO_DICT_EN = Object.fromEntries(
  Object.entries(AUTO_DICT_SR).map(([en, sr]) => [sr, en])
);

export function getLang() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return saved === 'en' || saved === 'sr' ? saved : 'sr';
  } catch {
    return 'sr';
  }
}

export function setLang(lang) {
  const next = lang === 'en' ? 'en' : 'sr';
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // ignore storage errors
  }
  if (typeof document !== 'undefined') {
    document.documentElement.lang = next;
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('tp3d:lang-change', { detail: { lang: next } }));
  }
  return next;
}

export function toggleLang() {
  return setLang(getLang() === 'sr' ? 'en' : 'sr');
}

export function t(key, fallback) {
  const lang = getLang();
  return TRANSLATIONS[lang]?.[key] ?? TRANSLATIONS.en?.[key] ?? fallback ?? key;
}

function applyAutoTranslate(root, lang) {
  if (!root) return;
  const dict = lang === 'sr' ? AUTO_DICT_SR : AUTO_DICT_EN;

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    const trimmed = node.nodeValue?.trim();
    if (!trimmed) continue;
    if (dict[trimmed]) {
      node.nodeValue = node.nodeValue.replace(trimmed, dict[trimmed]);
    }
  }

  root.querySelectorAll('input[placeholder], textarea[placeholder]').forEach((el) => {
    const ph = el.getAttribute('placeholder')?.trim();
    if (ph && dict[ph]) el.setAttribute('placeholder', dict[ph]);
  });
}

if (typeof window !== 'undefined') {
  const run = () => applyAutoTranslate(document.body, getLang());
  window.addEventListener('DOMContentLoaded', () => {
    run();
    const obs = new MutationObserver(() => {
      clearTimeout(window.__tp3dI18nTimer);
      window.__tp3dI18nTimer = setTimeout(run, 80);
    });
    obs.observe(document.body, { childList: true, subtree: true });
    setTimeout(run, 400);
  });
  window.addEventListener('tp3d:lang-change', run);
}
