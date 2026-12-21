/**
 * Lightweight SR / EN internationalization helper for Truck Packer 3D (vanilla JS).
 * Default language: Serbian ('sr'). Persisted in localStorage['tp3d_lang'].
 */

const STORAGE_KEY = 'tp3d_lang';

export const TRANSLATIONS = {
  sr: {
    'nav.packs': 'Pakovanja',
    'nav.cases': 'Kutije / Kejsovi',
    'nav.editor': '3D Editor',
    'nav.updates': 'Novosti',
    'nav.roadmap': 'Plan razvoja',
    'actions.newPack': 'Novo pakovanje',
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
    'nav.packs': 'Packs',
    'nav.cases': 'Cases',
    'nav.editor': '3D Editor',
    'nav.updates': 'Product Updates',
    'nav.roadmap': 'Roadmap',
    'actions.newPack': 'New Pack',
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
