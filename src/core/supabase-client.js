/**
 * @file supabase-client.js
 * @description PocketBase-backed drop-in replacement for SupabaseClient.
 * Keeps the exact same public API and window.SupabaseClient hooks.
 * Members and invites are stored directly inside workspaces.data (Option 1).
 * @module core/supabase-client
 * @updated 12/21/2026
 */

import {
  pbAuth,
  pbWorkspaces,
  getSavedAuth,
  saveAuth,
} from '../../pocketbase/pocketbase-catalog.js';

// ============================================================================
// SECTION: MODULE STATE
// ============================================================================

let _client = null;
let _session = null;
let _initPromise = null;
let _authEpoch = 0;
let _tabId = null;
let _authIntent = { type: null, ts: 0 };
let _accountCache = { key: null, ts: 0, data: null };
let _activeOrgId = null;
const _authState = { status: 'loading', session: null, user: null, updatedAt: 0 };
const _authListeners = new Set();

function initTabId() {
  if (_tabId) return _tabId;
  const key = '__tp3d_tab';
  try {
    const existing = sessionStorage.getItem(key);
    if (existing) {
      _tabId = existing;
      return _tabId;
    }
  } catch { /* ignore */ }
  _tabId = Math.random().toString(36).slice(2, 10).padEnd(8, '0').slice(0, 8);
  try { sessionStorage.setItem(key, _tabId); } catch { /* ignore */ }
  return _tabId;
}
initTabId();

function pbUserToSession(token, pbUser) {
  if (!token || !pbUser || !pbUser.id) return null;
  const email = pbUser.email || '';
  const name = pbUser.name || (email ? email.split('@')[0] : 'User');
  const user = {
    id: String(pbUser.id),
    email,
    user_metadata: {
      display_name: name,
      first_name: name,
      last_name: '',
      avatar_url: pbUser.avatar || '',
    },
    created_at: pbUser.created || new Date().toISOString(),
  };
  return {
    access_token: token,
    refresh_token: token,
    expires_at: Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 30,
    user,
  };
}

function updateAuthState(update = {}) {
  const prevUserId = _authState.user?.id || null;
  if (update.status) _authState.status = update.status;
  if (Object.prototype.hasOwnProperty.call(update, 'session')) {
    _authState.session = update.session || null;
    _session = update.session || null;
    if (!Object.prototype.hasOwnProperty.call(update, 'user')) {
      _authState.user = update.session?.user || null;
    }
  }
  if (Object.prototype.hasOwnProperty.call(update, 'user')) {
    _authState.user = update.user || null;
  }
  _authState.updatedAt = Date.now();
  const nextUserId = _authState.user?.id || null;
  if (prevUserId !== nextUserId) {
    _authEpoch += 1;
    _accountCache = { key: null, ts: 0, data: null };
  }
  return { didBumpEpoch: prevUserId !== nextUserId };
}

function emitAuthEvent(event, session) {
  _authListeners.forEach(cb => {
    try { cb(event, session); } catch { /* ignore */ }
  });
}

function getAuthKey(session) {
  if (!session?.user?.id) return 'anon';
  const suffix = session.access_token ? session.access_token.slice(-12) : '';
  return `${session.user.id}:${suffix}`;
}

function getStoredActiveOrgId() {
  try {
    return localStorage.getItem('tp3d:active-org-id') || _activeOrgId || null;
  } catch {
    return _activeOrgId || null;
  }
}

function setStoredActiveOrgId(orgId) {
  _activeOrgId = orgId ? String(orgId) : null;
  try {
    if (_activeOrgId) localStorage.setItem('tp3d:active-org-id', _activeOrgId);
    else localStorage.removeItem('tp3d:active-org-id');
  } catch { /* ignore */ }
}

function parseWorkspaceData(rec) {
  const raw = rec?.data;
  if (!raw) return { members: [], invites: [] };
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return {
        ...parsed,
        members: Array.isArray(parsed.members) ? parsed.members : [],
        invites: Array.isArray(parsed.invites) ? parsed.invites : [],
      };
    } catch {
      return { members: [], invites: [] };
    }
  }
  return {
    ...raw,
    members: Array.isArray(raw.members) ? raw.members : [],
    invites: Array.isArray(raw.invites) ? raw.invites : [],
  };
}

function mapWorkspaceToOrg(rec, fallbackOwnerId = '') {
  const ownerId = rec.owner_id || fallbackOwnerId || getCurrentUserId() || '';
  return {
    id: String(rec.id),
    name: rec.name || 'Workspace',
    slug: rec.slug || String(rec.id),
    avatar_url: '',
    logo_path: '',
    owner_id: ownerId,
    created_at: rec.created || new Date().toISOString(),
    updated_at: rec.updated || new Date().toISOString(),
    archived_at: null,
    role: 'owner',
    joined_at: rec.created || new Date().toISOString(),
    data: parseWorkspaceData(rec),
  };
}

function buildDefaultProfile(user) {
  if (!user) return null;
  return {
    id: user.id,
    email: user.email || '',
    display_name: user.user_metadata?.display_name || user.email || '',
    first_name: user.user_metadata?.first_name || '',
    last_name: user.user_metadata?.last_name || '',
    full_name: user.user_metadata?.display_name || '',
    bio: '',
    avatar_url: user.user_metadata?.avatar_url || '',
    created_at: user.created_at || new Date().toISOString(),
    _isDefault: false,
  };
}

async function fetchRawWorkspaces() {
  const res = await pbWorkspaces.list();
  return Array.isArray(res) ? res : (Array.isArray(res?.items) ? res.items : []);
}

async function fetchRawWorkspaceById(orgId) {
  const items = await fetchRawWorkspaces();
  const targetId = String(orgId || getStoredActiveOrgId() || '');
  return items.find(r => String(r.id) === targetId) || items[0] || null;
}

function userCanAccessWorkspace(rec, user) {
  if (!user) return true;
  if (!rec.owner_id || String(rec.owner_id) === String(user.id)) return true;
  const wsData = parseWorkspaceData(rec);
  const email = String(user.email || '').trim().toLowerCase();
  const inMembers = wsData.members.some(
    m => String(m.user_id || '') === String(user.id) || (email && String(m.email || '').trim().toLowerCase() === email)
  );
  const inInvites = wsData.invites.some(
    i => email && String(i.email || '').trim().toLowerCase() === email
  );
  return inMembers || inInvites;
}

// ============================================================================
// SECTION: PUBLIC API
// ============================================================================

export function getAuthEpoch() { return _authEpoch; }
export function getCurrentUserId() { return _authState.user?.id ? String(_authState.user.id) : null; }
export function getCurrentAuthKey() { return getAuthKey(_authState.session || _session); }
export function getTabId() { return initTabId(); }
export function isAuthProven() { return _authState.status === 'signed_in' && Boolean(_authState.session?.access_token); }
export function hasValidBundleCache() { return Boolean(_accountCache.data && Date.now() - _accountCache.ts < 60000); }

export function resetAccountBundleCache() {
  _authEpoch += 1;
  _accountCache = { key: null, ts: 0, data: null };
}

export function invalidateAccountCache() {
  _accountCache = { key: null, ts: 0, data: null };
}

export function debugAuthSnapshot() {
  return {
    tabId: getTabId(),
    epoch: _authEpoch,
    status: _authState.status,
    userId: getCurrentUserId(),
    authKey: getCurrentAuthKey(),
    activeOrgId: getStoredActiveOrgId(),
    provider: 'pocketbase',
  };
}

export function setAuthIntent(type) {
  _authIntent = { type: String(type || ''), ts: Date.now() };
}

export function consumeAuthIntent(type, windowMs = 10000) {
  const matches = _authIntent.type === String(type || '');
  const fresh = Date.now() - _authIntent.ts <= windowMs;
  if (matches && fresh) {
    _authIntent = { type: null, ts: 0 };
    return true;
  }
  if (!fresh) _authIntent = { type: null, ts: 0 };
  return false;
}

export function init() {
  if (_client) return Promise.resolve(_client);
  if (_initPromise) return _initPromise;

  _initPromise = (async () => {
    _client = {
      auth: {
        getSession: async () => ({ data: { session: _authState.session }, error: null }),
        getUser: async () => ({ data: { user: _authState.user }, error: null }),
        onAuthStateChange: (cb) => {
          _authListeners.add(cb);
          if (_authState.status !== 'loading') {
            setTimeout(() => {
              try {
                cb(_authState.status === 'signed_in' ? 'SIGNED_IN' : 'INITIAL_SESSION', _authState.session);
              } catch { /* ignore */ }
            }, 0);
          }
          return { data: { subscription: { unsubscribe: () => _authListeners.delete(cb) } } };
        },
        signInWithPassword: async ({ email, password }) => {
          try {
            const data = await signIn(email, password);
            return { data, error: null };
          } catch (error) {
            return { data: null, error };
          }
        },
        signOut: async (opts) => {
          await signOut(opts);
          return { error: null };
        },
      },
    };

    const saved = getSavedAuth();
    if (saved?.token && saved?.user) {
      const restored = pbUserToSession(saved.token, saved.user);
      updateAuthState({ status: 'signed_in', session: restored, user: restored?.user || null });
      setTimeout(() => {
        emitAuthEvent('SIGNED_IN', restored);
        getAccountBundleSingleFlight({ force: true }).catch(() => {});
      }, 0);
    } else {
      updateAuthState({ status: 'signed_out', session: null, user: null });
      setTimeout(() => {
        emitAuthEvent('INITIAL_SESSION', null);
      }, 0);
    }

    return _client;
  })();

  return _initPromise;
}

export function getClient() { return _client; }
export function getSession() { return _authState.session || null; }
export function getUser() { return _authState.user || null; }
export function getAuthState() { return { ..._authState }; }

export async function awaitAuthReady() {
  if (_authState.status === 'loading') await init();
  return _authState.status === 'signed_in' && _authState.session
    ? { ok: true, reason: 'ready' }
    : { ok: false, reason: 'signed_out' };
}

export async function getSessionSingleFlightSafe() { return _authState.session || null; }
export async function getSessionSingleFlight() { return { session: _authState.session, user: _authState.user }; }
export async function getUserSingleFlight() { return _authState.user || null; }
export async function validateSessionSoft() {
  return { ok: Boolean(_authState.session), session: _authState.session };
}

export async function validateSessionRevocation() {
  return { ok: true, skipped: true, reason: 'pocketbase' };
}

export function onAuthStateChange(handler) {
  const cb = typeof handler === 'function' ? handler : () => {};
  _authListeners.add(cb);
  if (_authState.status !== 'loading') {
    setTimeout(() => {
      try {
        cb(_authState.status === 'signed_in' ? 'SIGNED_IN' : 'INITIAL_SESSION', _authState.session);
      } catch { /* ignore */ }
    }, 0);
  }
  return () => _authListeners.delete(cb);
}

export async function signIn(email, password) {
  setAuthIntent('signIn');
  const res = await pbAuth.signIn(String(email || '').trim(), String(password || ''));
  const session = pbUserToSession(res.token, res.record);
  updateAuthState({ status: 'signed_in', session, user: session.user });
  emitAuthEvent('SIGNED_IN', session);
  return { session, user: session.user };
}

export async function signUp(email, password) {
  setAuthIntent('signIn');
  const cleanEmail = String(email || '').trim();
  await pbAuth.signUp(cleanEmail, String(password || ''), cleanEmail.split('@')[0]);
  return signIn(cleanEmail, password);
}

export async function signOut() {
  saveAuth(null);
  setStoredActiveOrgId(null);
  updateAuthState({ status: 'signed_out', session: null, user: null });
  invalidateAccountCache();
  emitAuthEvent('SIGNED_OUT', null);
  try {
    window.dispatchEvent(new CustomEvent('tp3d:auth-signed-out', { detail: { offline: false } }));
  } catch { /* ignore */ }
  return { ok: true, offline: false };
}

export async function refreshSession() {
  const saved = getSavedAuth();
  if (!saved?.token) return null;
  try {
    const res = await pbAuth.refresh();
    const session = pbUserToSession(res.token, res.record);
    updateAuthState({ status: 'signed_in', session, user: session.user });
    return session;
  } catch {
    return _authState.session;
  }
}

export async function resendConfirmation() { return true; }
export async function resetPasswordForEmail() { return true; }
export async function updateUserPassword() { throw new Error('Promena šifre je dostupna u PocketBase admin panelu.'); }
export async function signInWithOAuth() { throw new Error('OAuth nije podešen za PocketBase.'); }

export async function getProfile() {
  return buildDefaultProfile(_authState.user);
}

export async function getMyProfileStatus() { return null; }

export async function updateProfile(updates = {}) {
  const user = _authState.user;
  if (!user) return null;
  return { ...buildDefaultProfile(user), ...updates, updated_at: new Date().toISOString() };
}

export async function getUserOrganizationsAuthoritative() {
  try {
    const items = await fetchRawWorkspaces();
    const visible = items.filter(rec => userCanAccessWorkspace(rec, _authState.user));
    const orgs = visible.map(rec => mapWorkspaceToOrg(rec));
    if (orgs.length > 0 && !orgs.some(o => o.id === getStoredActiveOrgId())) {
      setStoredActiveOrgId(orgs[0].id);
    }
    return { orgs, authoritative: true };
  } catch (err) {
    console.warn('[PB Workspaces] list failed', err);
    return { orgs: [], authoritative: false };
  }
}

export async function getUserOrganizations() {
  const { orgs } = await getUserOrganizationsAuthoritative();
  return orgs;
}

export async function getUserArchivedOrganizations() { return []; }

export async function getMyMembership() {
  const org = await getCurrentOrganization();
  if (!org) return null;
  return {
    id: `pb-mem-${org.id}`,
    organization_id: org.id,
    role: 'owner',
    joined_at: org.created_at,
    invited_by: null,
  };
}

export async function getAccountBundleSingleFlight({ force = false } = {}) {
  if (_authState.status !== 'signed_in' || !_authState.session || !_authState.user) {
    return {
      key: 'anon',
      canceled: false,
      epoch: _authEpoch,
      session: null,
      user: null,
      profile: null,
      orgs: [],
      membership: null,
      activeOrg: null,
      orgCount: 0,
      activeOrgId: null,
      partial: false,
      fetchedAt: Date.now(),
      reason: 'No active session',
    };
  }

  const authKey = getAuthKey(_authState.session);
  if (!force && _accountCache.key === authKey && Date.now() - _accountCache.ts < 60000 && _accountCache.data) {
    return _accountCache.data;
  }

  const { orgs } = await getUserOrganizationsAuthoritative();
  const storedId = getStoredActiveOrgId();
  const activeOrg = orgs.find(o => o.id === storedId) || orgs[0] || null;
  const activeOrgId = activeOrg ? activeOrg.id : null;
  if (activeOrgId) setStoredActiveOrgId(activeOrgId);

  const bundle = {
    key: authKey,
    canceled: false,
    epoch: _authEpoch,
    session: _authState.session,
    user: _authState.user,
    profile: buildDefaultProfile(_authState.user),
    orgs,
    membership: activeOrgId
      ? { id: `pb-mem-${activeOrgId}`, organization_id: activeOrgId, role: 'owner', joined_at: activeOrg.created_at }
      : null,
    activeOrg,
    orgCount: orgs.length,
    activeOrgId,
    partial: false,
    authProofStale: false,
    reason: '',
    fetchedAt: Date.now(),
  };

  _accountCache = { key: authKey, ts: Date.now(), data: bundle };
  return bundle;
}

export async function getOrganization(orgId) {
  const orgs = await getUserOrganizations();
  return orgs.find(o => o.id === String(orgId)) || orgs[0] || null;
}

export async function getCurrentOrganization() {
  const orgs = await getUserOrganizations();
  const storedId = getStoredActiveOrgId();
  const found = orgs.find(o => o.id === storedId) || orgs[0] || null;
  if (found) setStoredActiveOrgId(found.id);
  return found;
}

export async function getMyOrgRole() { return 'owner'; }

// ============================================================================
// SECTION: MEMBERS & INVITES (Option 1: stored in workspaces.data)
// ============================================================================

export async function getOrganizationMembers(orgId) {
  const rec = await fetchRawWorkspaceById(orgId);
  const resolvedOrgId = rec ? String(rec.id) : String(orgId || getStoredActiveOrgId() || 'local');
  const wsData = parseWorkspaceData(rec);
  const user = _authState.user;

  const ownerEntry = user ? [{
    id: `pb-owner-${resolvedOrgId}`,
    organization_id: resolvedOrgId,
    user_id: user.id,
    role: 'owner',
    joined_at: rec?.created || user.created_at,
    profile: buildDefaultProfile(user),
  }] : [];

  const addedMembers = wsData.members
    .filter(m => !user || (m.email?.toLowerCase() !== user.email?.toLowerCase() && m.user_id !== user.id))
    .map(m => ({
      id: m.id || `pb-mem-${m.email}`,
      organization_id: resolvedOrgId,
      user_id: m.user_id || m.id || m.email,
      role: m.role || 'member',
      joined_at: m.joined_at || new Date().toISOString(),
      profile: {
        id: m.user_id || m.id || m.email,
        email: m.email || '',
        display_name: m.name || (m.email ? m.email.split('@')[0] : 'Member'),
        full_name: m.name || (m.email ? m.email.split('@')[0] : 'Member'),
        avatar_url: '',
      },
    }));

  return [...ownerEntry, ...addedMembers];
}

export async function getOrganizationInvites(orgId) {
  const rec = await fetchRawWorkspaceById(orgId);
  if (!rec) return [];
  const wsData = parseWorkspaceData(rec);
  return wsData.invites.map(inv => ({
    id: inv.id,
    organization_id: String(rec.id),
    email: inv.email,
    role: inv.role || 'member',
    status: inv.status || 'pending',
    created_at: inv.created_at || new Date().toISOString(),
  }));
}

export async function inviteOrganizationMember(orgId, email, role = 'member') {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail || !cleanEmail.includes('@')) {
    throw new Error('Unesi ispravan email.');
  }
  const rec = await fetchRawWorkspaceById(orgId);
  if (!rec) throw new Error('Workspace nije pronađen.');

  const wsData = parseWorkspaceData(rec);
  const exists = wsData.members.some(m => String(m.email || '').toLowerCase() === cleanEmail);
  if (!exists) {
    wsData.members.push({
      id: `pb-mem-${Date.now()}`,
      user_id: '',
      email: cleanEmail,
      name: cleanEmail.split('@')[0],
      role: role || 'member',
      joined_at: new Date().toISOString(),
    });
  }

  await pbWorkspaces.update(String(rec.id), { data: wsData });
  invalidateAccountCache();
  return { ok: true, email: cleanEmail, role };
}

export async function updateOrganizationMemberRole(orgId, memberId, newRole) {
  const rec = await fetchRawWorkspaceById(orgId);
  if (!rec) return null;
  const wsData = parseWorkspaceData(rec);
  const target = wsData.members.find(m => m.id === memberId || m.user_id === memberId || m.email === memberId);
  if (!target) return null;
  target.role = newRole || 'member';
  await pbWorkspaces.update(String(rec.id), { data: wsData });
  invalidateAccountCache();
  return target;
}

export async function removeOrganizationMember(orgId, memberId) {
  const rec = await fetchRawWorkspaceById(orgId);
  if (!rec) return false;
  const wsData = parseWorkspaceData(rec);
  wsData.members = wsData.members.filter(
    m => m.id !== memberId && m.user_id !== memberId && m.email !== memberId
  );
  await pbWorkspaces.update(String(rec.id), { data: wsData });
  invalidateAccountCache();
  return true;
}

export async function revokeOrganizationInvite(orgId, inviteId) {
  const rec = await fetchRawWorkspaceById(orgId);
  if (!rec) return false;
  const wsData = parseWorkspaceData(rec);
  wsData.invites = wsData.invites.filter(i => i.id !== inviteId);
  await pbWorkspaces.update(String(rec.id), { data: wsData });
  invalidateAccountCache();
  return true;
}

export async function archiveOrganization() { return true; }

export async function updateOrganization(orgId, updates = {}) {
  const rec = await pbWorkspaces.update(String(orgId), updates);
  invalidateAccountCache();
  return mapWorkspaceToOrg(rec);
}

export async function createOrganization({ name }) {
  const normalizedName = String(name || '').trim().replace(/\s+/g, ' ');
  if (!normalizedName || normalizedName.length > 120) {
    throw new Error('Enter a workspace name between 1 and 120 characters.');
  }
  const ownerId = getCurrentUserId() || 'local';
  const slug = normalizedName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'workspace';

  const rec = await pbWorkspaces.create({
    name: normalizedName,
    slug,
    owner_id: ownerId,
    data: { createdBy: ownerId, members: [], invites: [] },
  });

  const org = mapWorkspaceToOrg(rec, ownerId);
  setStoredActiveOrgId(org.id);

  const membership = {
    id: `pb-mem-${org.id}`,
    organization_id: org.id,
    user_id: ownerId,
    role: 'owner',
    joined_at: org.joined_at,
  };

  invalidateAccountCache();
  return { org, membership };
}

export async function uploadAvatar() { throw new Error('Avatar upload nije podešen.'); }
export async function deleteAvatar() { return true; }
export async function uploadOrgLogo() { throw new Error('Logo upload nije podešen.'); }
export async function getOrgLogoUrl() { return null; }
export async function requestAccountDeletion() { return { ok: true }; }

// ============================================================================
// SECTION: GLOBAL HOOKS
// ============================================================================

try {
  const api = {
    init,
    getClient,
    getSession,
    getUser,
    getAuthState,
    getAuthEpoch,
    getCurrentUserId,
    getCurrentAuthKey,
    getTabId,
    isAuthProven,
    hasValidBundleCache,
    awaitAuthReady,
    getSessionSingleFlight,
    getSessionSingleFlightSafe,
    getUserSingleFlight,
    getAccountBundleSingleFlight,
    validateSessionSoft,
    resetAccountBundleCache,
    invalidateAccountCache,
    debugAuthSnapshot,
    setAuthIntent,
    consumeAuthIntent,
    onAuthStateChange,
    signIn,
    signUp,
    signOut,
    refreshSession,
    resendConfirmation,
    resetPasswordForEmail,
    updateUserPassword,
    signInWithOAuth,
    getProfile,
    getMyProfileStatus,
    updateProfile,
    getUserOrganizations,
    getUserOrganizationsAuthoritative,
    getUserArchivedOrganizations,
    getMyMembership,
    getOrganization,
    getCurrentOrganization,
    getMyOrgRole,
    getOrganizationMembers,
    getOrganizationInvites,
    inviteOrganizationMember,
    updateOrganizationMemberRole,
    removeOrganizationMember,
    revokeOrganizationInvite,
    archiveOrganization,
    updateOrganization,
    uploadAvatar,
    deleteAvatar,
    requestAccountDeletion,
    getOrgLogoUrl,
    uploadOrgLogo,
    createOrganization,
  };

  if (typeof window !== 'undefined') {
    window.__TP3D_SUPABASE_API = window.__TP3D_SUPABASE_API || {};
    Object.assign(window.__TP3D_SUPABASE_API, api);

    window.__TP3D_SUPABASE = window.__TP3D_SUPABASE || {};
    Object.assign(window.__TP3D_SUPABASE, api);

    window.SupabaseClient = window.SupabaseClient || {};
    Object.assign(window.SupabaseClient, api);
  }
} catch { /* ignore */ }
