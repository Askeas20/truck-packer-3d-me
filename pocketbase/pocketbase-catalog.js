const DEFAULT_PB_URL = 'http://pocketbase-vtzwylsddbdynuoxulssbsix.91.98.64.133.sslip.io';
export const BASE_URL = (import.meta.env.VITE_POCKETBASE_URL || DEFAULT_PB_URL).replace(/\/$/, '');

const PB_AUTH_KEY = 'tp3d_pb_auth';

export function getSavedAuth() {
  try {
    const raw = localStorage.getItem(PB_AUTH_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveAuth(auth) {
  try {
    if (auth) localStorage.setItem(PB_AUTH_KEY, JSON.stringify(auth));
    else localStorage.removeItem(PB_AUTH_KEY);
  } catch {
    // ignore storage errors
  }
}

async function pbRequest(path, options = {}) {
  const auth = getSavedAuth();
  const headers = {
    'Content-Type': 'application/json',
    ...(auth?.token ? { Authorization: `Bearer ${auth.token}` } : {}),
    ...(options.headers || {}),
  };

  const res = await fetch(`${BASE_URL}${path}`, {
    ...options,
    headers,
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`PocketBase ${res.status}: ${text}`);
  }
  if (res.status === 204) return null;
  return res.json();
}

export const pbAuth = {
  signIn: async (email, password) => {
    const data = await pbRequest('/api/collections/users/auth-with-password', {
      method: 'POST',
      body: JSON.stringify({ identity: email, password }),
    });
    saveAuth({ token: data.token, user: data.record });
    return data;
  },
  signUp: async (email, password, name = '') => {
    const user = await pbRequest('/api/collections/users/records', {
      method: 'POST',
      body: JSON.stringify({
        email,
        password,
        passwordConfirm: password,
        name: name || email.split('@')[0],
      }),
    });
    return user;
  },
  refresh: async () => {
    const data = await pbRequest('/api/collections/users/auth-refresh', {
      method: 'POST',
    });
    saveAuth({ token: data.token, user: data.record });
    return data;
  },
  signOut: () => saveAuth(null),
  getSession: () => getSavedAuth(),
};

export const pbWorkspaces = {
  list: () => pbRequest('/api/collections/workspaces/records?perPage=200&sort=-created'),
  get: (id) => pbRequest(`/api/collections/workspaces/records/${id}`),
  create: (data) =>
    pbRequest('/api/collections/workspaces/records', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  update: (id, data) =>
    pbRequest(`/api/collections/workspaces/records/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  remove: (id) =>
    pbRequest(`/api/collections/workspaces/records/${id}`, {
      method: 'DELETE',
    }),
};

export const pbCases = {
  list: () => pbRequest('/api/collections/cases/records?perPage=500&sort=-created'),
  get: (id) => pbRequest(`/api/collections/cases/records/${id}`),
  create: (data) =>
    pbRequest('/api/collections/cases/records', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  update: (id, data) =>
    pbRequest(`/api/collections/cases/records/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  remove: (id) =>
    pbRequest(`/api/collections/cases/records/${id}`, {
      method: 'DELETE',
    }),
};

export const pbPacks = {
  list: () => pbRequest('/api/collections/packs/records?perPage=500&sort=-created'),
  get: (id) => pbRequest(`/api/collections/packs/records/${id}`),
  create: (data) =>
    pbRequest('/api/collections/packs/records', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  update: (id, data) =>
    pbRequest(`/api/collections/packs/records/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  remove: (id) =>
    pbRequest(`/api/collections/packs/records/${id}`, {
      method: 'DELETE',
    }),
};
