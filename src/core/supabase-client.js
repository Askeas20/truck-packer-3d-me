/**
 * @file supabase-client.js
 * @description PocketBase-backed drop-in replacement for SupabaseClient.
 * Keeps the exact same public API and window.SupabaseClient hooks so the rest
 * of Truck Packer 3D works without touching auth-service.js or organization-service.js.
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
    const res = await pbWorkspaces.list();
    const items = Array.isArray(res) ? res : (Array.isArray(res?.items) ? res.items : []);
    const orgs = items.map(rec => mapWorkspaceToOrg(rec));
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
  const orgs = await getUserOrganizations();
  if (!orgs.length) return null;
  return {
    id: `pb-mem-${orgs[0].id}`,
    organization_id: orgs[0].id,
    role: 'owner',
    joined_at: orgs[0].created_at,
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
  const activeOrg = orgs[0] || null;
  const activeOrgId = activeOrg ? activeOrg.id : null;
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
  return orgs.find(o => o.id === String(orgId)) || null;
}

export async function getCurrentOrganization() {
  const orgs = await getUserOrganizations();
  return orgs[0] || null;
}

export async function getMyOrgRole() { return 'owner'; }

export async function getOrganizationMembers(orgId) {
  const user = _authState.user;
  if (!user) return [];
  return [{
    id: `pb-mem-${orgId}`,
    organization_id: String(orgId),
    user_id: user.id,
    role: 'owner',
    joined_at: user.created_at,
    profile: buildDefaultProfile(user),
  }];
}

export async function getOrganizationInvites() { return []; }
export async function updateOrganizationMemberRole() { return null; }
export async function removeOrganizationMember() { return true; }
export async function revokeOrganizationInvite() { return true; }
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
    data: { createdBy: ownerId },
  });

  const org = mapWorkspaceToOrg(rec, ownerId);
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
