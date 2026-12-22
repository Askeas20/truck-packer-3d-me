/**
 * @file case-library.js
 * @description UI-free service module for case library operations and state updates (with PocketBase sync).
 * @module services/case-library
 * @created Unknown
 * @updated 12/22/2026
 * @author Truck Packer 3D Team
 */

// ============================================================================
// SECTION: IMPORTS AND DEPENDENCIES
// ============================================================================

import * as StateStore from '../core/state-store.js';
import * as Utils from '../core/utils/index.js';
import * as CoreDefaults from '../core/defaults.js';
import * as CategoryService from './category-service.js';
import { pbCases } from '../../pocketbase/pocketbase-catalog.js';
import {
  applyCanonicalCargoFields,
  pickSafeExtensions,
  CANONICAL_CASE_KEYS,
  parseCargoDimension,
  caseSafeReuseEqual,
} from '../core/cargo-canonical.js';
import {
  assertBusinessIdentityValue,
  assertItemCodeAvailable,
  normalizeBusinessIdentityComparison,
} from '../core/business-identity.js';

// ============================================================================
// SECTION: POCKETBASE SYNC HELPERS
// ============================================================================

const _pbIdByCaseId = new Map();

function syncCaseToPocketBase(caseObj, action = 'upsert') {
  try {
    if (!caseObj || !caseObj.id) {
      console.warn('[PB Cases] skip sync: missing caseObj or id', caseObj);
      return;
    }

    console.log(`[PB Cases] sync start (${action}):`, caseObj.id, caseObj.name);

    if (action === 'delete') {
      const pbId = _pbIdByCaseId.get(caseObj.id);
      if (pbId) {
        pbCases
          .remove(pbId)
          .then(() => console.log('[PB Cases] deleted ok:', pbId))
          .catch(err => console.error('[PB Cases] delete failed:', err));
        _pbIdByCaseId.delete(caseObj.id);
      }
      return;
    }

    const activeWorkspaceId =
      (typeof localStorage !== 'undefined' && localStorage.getItem('tp3d:active-org-id')) ||
      caseObj.id;

    const payload = {
      workspace: activeWorkspaceId,
      name: caseObj.name || 'Case',
      category: caseObj.category || 'default',
      color: caseObj.color || '#9ca3af',
      dimensions: caseObj.dimensions || {},
      weight: Number(caseObj.weight) || 0,
      data: caseObj,
    };

    const existingPbId = _pbIdByCaseId.get(caseObj.id);
    if (existingPbId) {
      console.log('[PB Cases] updating record:', existingPbId, payload);
      pbCases
        .update(existingPbId, payload)
        .then(rec => console.log('[PB Cases] update ok:', rec?.id || existingPbId))
        .catch(err => console.error('[PB Cases] update failed:', err));
    } else {
      console.log('[PB Cases] creating record:', payload);
      pbCases
        .create(payload)
        .then(rec => {
          console.log('[PB Cases] create ok:', rec);
          if (rec && rec.id) _pbIdByCaseId.set(caseObj.id, rec.id);
        })
        .catch(err => console.error('[PB Cases] create failed:', err));
    }
  } catch (err) {
    console.error('[PB Cases] sync error:', err);
  }
}

export async function loadCasesFromPocketBase() {
  try {
    const res = await pbCases.list();
    const items = Array.isArray(res) ? res : (Array.isArray(res?.items) ? res.items : []);
    console.log('[PB Cases] loaded items:', items.length);
    if (!items.length) return [];

    const current = getCases();
    const byId = new Map(current.map(c => [c.id, c]));

    items.forEach(rec => {
      const raw = rec.data && typeof rec.data === 'object' ? rec.data : {};
      const localId = raw.id || rec.workspace || rec.id;
      _pbIdByCaseId.set(localId, rec.id);
      if (!byId.has(localId)) {
        const mergedCase = {
          ...raw,
          id: localId,
          name: raw.name || rec.name || 'Case',
          category: raw.category || rec.category || 'default',
          color: raw.color || rec.color || '#9ca3af',
          dimensions: raw.dimensions || rec.dimensions || { length: 0, width: 0, height: 0 },
          weight: raw.weight ?? rec.weight ?? 0,
        };
        byId.set(localId, mergedCase);
      }
    });

    const merged = Array.from(byId.values());
    StateStore.set({ caseLibrary: merged }, { skipHistory: true });
    return merged;
  } catch (err) {
    console.error('[PB Cases] load failed:', err);
    return [];
  }
}

// ============================================================================
// SECTION: CORE CASE LIBRARY LOGIC
// ============================================================================

function canonicalizeCaseCargoFields(c) {
  return applyCanonicalCargoFields(c);
}

function applyCaseDefaultColor(caseObj) {
  const next = { ...(caseObj || {}) };
  const existing = String(next.color || '').trim();
  if (existing) return next;
  const key =
    String(next.category || 'default')
      .trim()
      .toLowerCase() || 'default';
  const cats = CoreDefaults.categories || [];
  const found = cats.find(c => c.key === key) || cats.find(c => c.key === 'default');
  next.color = (found && found.color) || '#9ca3af';
  return next;
}

function normalizeCategoryFilterKey(value) {
  return String(value || '')
    .trim()
    .toLowerCase();
}

export function getCases() {
  return StateStore.get('caseLibrary') || [];
}

export function getById(caseId) {
  return getCases().find(c => c.id === caseId) || null;
}

export function buildStorableCase(caseData) {
  const now = Date.now();
  const next = canonicalizeCaseCargoFields(applyCaseDefaultColor({ ...caseData }));
  next.itemCode = assertBusinessIdentityValue(next.itemCode, {
    field: 'itemCode',
    required: false,
  });
  next.updatedAt = now;
  if (!next.createdAt) next.createdAt = now;
  const dims = next.dimensions && typeof next.dimensions === 'object' ? next.dimensions : {};
  next.dimensions = {
    length: parseCargoDimension(dims.length).value,
    width: parseCargoDimension(dims.width).value,
    height: parseCargoDimension(dims.height).value,
  };
  next.volume = Utils.volumeInCubicInches(next.dimensions);
  const safeExtensions = pickSafeExtensions(next, CANONICAL_CASE_KEYS);
  const rec = /** @type {Record<string, unknown>} */ (next);
  for (const k of Object.keys(rec)) {
    if (!CANONICAL_CASE_KEYS.has(k)) delete rec[k];
  }
  Object.assign(next, safeExtensions);
  return next;
}

function prepareCaseUpsert(caseData, cases) {
  const idx = cases.findIndex(c => c.id === caseData.id);
  const next = buildStorableCase(caseData);
  next.itemCode = assertItemCodeAvailable(next.itemCode, cases, { excludeId: next.id });
  const nextCases = idx > -1 ? cases.map((c, i) => (i === idx ? next : c)) : [...cases, next];
  return { case: next, cases: nextCases };
}

export function upsert(caseData) {
  const { case: next, cases: nextCases } = prepareCaseUpsert(caseData, getCases());
  StateStore.set({ caseLibrary: nextCases });
  syncCaseToPocketBase(next, 'upsert');
}

export function prepareCaseSave(caseData, cases = getCases()) {
  return prepareCaseUpsert(caseData, cases);
}

export function commitCaseWithCategory(caseData, categoryUpdate) {
  const { case: next, cases: nextCases } = prepareCaseUpsert(caseData, getCases());
  const setPatch = { caseLibrary: nextCases };
  let category = null;
  if (categoryUpdate) {
    const calculated = CategoryService.calculateUpsert(categoryUpdate);
    category = calculated.category;
    if (calculated.preferences) setPatch.preferences = calculated.preferences;
  }
  StateStore.set(setPatch);
  syncCaseToPocketBase(next, 'upsert');
  return { case: next, category };
}

export function commitCasesWithCategory(casePatches, categoryUpdate) {
  const patches = Array.isArray(casePatches) ? casePatches : [];
  let cases = getCases();
  const updated = [];
  patches.forEach(patch => {
    const existing = cases.find(c => c.id === patch.id);
    if (!existing) return;
    const { case: next, cases: nextCases } = prepareCaseUpsert({ ...existing, ...patch }, cases);
    cases = nextCases;
    updated.push(next);
  });

  const setPatch = {};
  let category = null;
  if (categoryUpdate) {
    const calculated = CategoryService.calculateUpsert(categoryUpdate);
    category = calculated.category;
    if (calculated.preferences) setPatch.preferences = calculated.preferences;
  }
  if (updated.length) setPatch.caseLibrary = cases;
  if (Object.keys(setPatch).length) StateStore.set(setPatch);
  updated.forEach(c => syncCaseToPocketBase(c, 'upsert'));
  return { cases: updated, category };
}

export function remove(caseId) {
  const existing = getById(caseId);
  const cases = getCases().filter(c => c.id !== caseId);
  StateStore.set({ caseLibrary: cases });
  if (existing) syncCaseToPocketBase(existing, 'delete');
}

export function duplicate(caseId) {
  const original = getById(caseId);
  if (!original) return null;
  const now = Date.now();
  const copy = {
    ...Utils.deepClone(original),
    id: Utils.uuid(),
    name: original.name + ' (Copy)',
    itemCode: null,
    createdAt: now,
    updatedAt: now,
  };
  upsert(copy);
  return getById(copy.id);
}

export function search(query, categoryKeys) {
  const q = normalizeBusinessIdentityComparison(query);
  const cats = (categoryKeys || [])
    .map(normalizeCategoryFilterKey)
    .filter(k => k && k !== 'all');
  const matchesValue = value => {
    const normalized = normalizeBusinessIdentityComparison(value);
    return q != null && normalized != null && normalized.includes(q);
  };
  return getCases().filter(c => {
    const matchesQ = q == null || matchesValue(c.name) || matchesValue(c.manufacturer) || matchesValue(c.itemCode);
    const caseCategory = normalizeCategoryFilterKey(c.category || 'default') || 'default';
    const matchesCat = !cats.length || cats.includes(caseCategory);
    return matchesQ && matchesCat;
  });
}

export function countsByCategory() {
  const counts = {};
  getCases().forEach(c => {
    const key = normalizeCategoryFilterKey(c.category || 'default') || 'default';
    counts[key] = (counts[key] || 0) + 1;
  });
  return counts;
}

// ============================================================================
// SECTION: CASE CATALOG IMPORT (Milestone C — portable Case Catalog exchange)
// ============================================================================

function hasValidCaseGeometry(c) {
  if (!c || typeof c !== 'object') return false;
  const d = c.dimensions;
  if (!d || typeof d !== 'object') return false;
  const ok = v => Number.isFinite(Number(v)) && Number(v) > 0;
  return ok(d.length) && ok(d.width) && ok(d.height);
}

function planPortableCategoryImport(incomingCategories) {
  const rawPreferences = StateStore.get('preferences') || {};
  const localCategories = new Map(
    (Array.isArray(rawPreferences.categories) ? rawPreferences.categories : [])
      .filter(c => c && c.key)
      .map(c => [String(c.key).trim().toLowerCase(), c])
  );
  const categoriesToAdd = [];
  const categoryConflicts = [];
  const seenCategoryKeys = new Set();
  (Array.isArray(incomingCategories) ? incomingCategories : []).forEach(cat => {
    const key = String((cat && cat.key) || '').trim().toLowerCase();
    if (!key || seenCategoryKeys.has(key)) return;
    seenCategoryKeys.add(key);
    const local = localCategories.get(key);
    if (!local) {
      categoriesToAdd.push({ key, name: cat.name || null, color: cat.color || null });
      return;
    }
    const nameDiffers = cat.name && String(cat.name).trim() !== String(local.name || '').trim();
    const colorDiffers =
      cat.color && String(cat.color).trim().toLowerCase() !== String(local.color || '').trim().toLowerCase();
    if (nameDiffers || colorDiffers) {
      categoryConflicts.push({
        key,
        localName: local.name,
        localColor: local.color,
        importedName: cat.name || null,
        importedColor: cat.color || null,
      });
    }
  });
  return { categoriesToAdd, categoryConflicts };
}

export function planCaseCatalogImport(incomingCases, incomingCategories = []) {
  const list = Array.isArray(incomingCases) ? incomingCases : [];
  const currentCases = getCases();
  const caseById = new Map(currentCases.map(c => [c.id, c]));
  const caseByName = new Map(currentCases.map(c => [String(c.name || '').trim().toLowerCase(), c]));
  const newCases = [];
  const reused = [];
  const conflicts = [];
  const rejected = [];
  const { categoriesToAdd, categoryConflicts } = planPortableCategoryImport(incomingCategories);

  const makeUniqueImportedName = name => {
    const base = String(name || 'Imported Case').trim() || 'Imported Case';
    let candidate = `${base} (Imported)`;
    let n = 2;
    while (caseByName.has(candidate.trim().toLowerCase())) {
      candidate = `${base} (Imported ${n})`;
      n += 1;
    }
    return candidate;
  };

  list.forEach((raw, index) => {
    if (!raw || typeof raw !== 'object' || !String(raw.id || '').trim()) {
      rejected.push({ index, id: raw && raw.id, name: raw && raw.name, reason: 'missing or invalid id', raw });
      return;
    }
    if (!hasValidCaseGeometry(raw)) {
      rejected.push({ index, id: raw.id, name: raw.name, reason: 'missing or invalid dimensions', raw });
      return;
    }

    const nameKey = String(raw.name || '').trim().toLowerCase();
    const localById = caseById.get(raw.id);
    const localByName = nameKey ? caseByName.get(nameKey) : null;

    if (localById && caseSafeReuseEqual(localById, raw)) {
      reused.push({ id: raw.id, name: raw.name, matchedId: localById.id, reason: 'already present (identical)', raw });
      return;
    }
    if (!localById && localByName && caseSafeReuseEqual(localByName, raw)) {
      reused.push({ id: raw.id, name: raw.name, matchedId: localByName.id, reason: 'matches existing case by name', raw });
      return;
    }

    const conflictKind = localById ? 'id-conflict' : (localByName ? 'name-conflict' : null);
    const copy = Utils.deepClone(raw);
    if (conflictKind) {
      copy.id = Utils.uuid();
      copy.name = makeUniqueImportedName(raw.name);
    }

    let storable;
    try {
      storable = buildStorableCase(copy);
      storable.itemCode = assertItemCodeAvailable(storable.itemCode, [...currentCases, ...newCases]);
    } catch (err) {
      rejected.push({ index, id: raw.id, name: raw.name, reason: (err && err.message) || 'could not be imported', raw });
      return;
    }

    newCases.push(storable);
    caseById.set(storable.id, storable);
    const newNameKey = String(storable.name || '').trim().toLowerCase();
    if (newNameKey) caseByName.set(newNameKey, storable);
    if (conflictKind) {
      conflicts.push({
        kind: conflictKind,
        importedId: raw.id,
        importedName: String(raw.name || ''),
        newId: storable.id,
        newName: storable.name,
      });
    }
  });

  return {
    currentCases,
    newCases,
    finalCases: [...currentCases, ...newCases],
    reused,
    conflicts,
    rejected,
    categoriesToAdd,
    categoryConflicts,
    incomingCategories: Array.isArray(incomingCategories) ? incomingCategories : [],
  };
}

export function commitCaseCatalogImportPlan(plan) {
  if (plan.newCases.length) {
    StateStore.set({ caseLibrary: plan.finalCases });
    plan.newCases.forEach(c => syncCaseToPocketBase(c, 'upsert'));
  }
  const categoryPlan = planPortableCategoryImport(plan.incomingCategories);
  plan.categoriesToAdd = categoryPlan.categoriesToAdd;
  plan.categoryConflicts = categoryPlan.categoryConflicts;
  plan.categoriesToAdd.forEach(cat => CategoryService.upsert(cat));
  return plan;
}

export function importCaseCatalogPayload(incomingCases, incomingCategories = []) {
  return commitCaseCatalogImportPlan(planCaseCatalogImport(incomingCases, incomingCategories));
}

// ============================================================================
// SECTION: AUTO-LOAD CASES FROM POCKETBASE
// ============================================================================

if (typeof window !== 'undefined') {
  const triggerCasesLoad = () => {
    loadCasesFromPocketBase().then(merged => {
      if (!merged || !merged.length) return;
      const screen = StateStore.get('currentScreen');
      StateStore.set({ caseLibrary: [...merged], currentScreen: screen });
      window.dispatchEvent(new CustomEvent('tp3d:cases-loaded', { detail: { cases: merged } }));
      if (typeof StateStore?.notify === 'function') StateStore.notify();
    });
  };
  setTimeout(triggerCasesLoad, 1600);
  setTimeout(triggerCasesLoad, 4200);
}
