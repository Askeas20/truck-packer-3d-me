const BASE_URL = (import.meta.env.VITE_POCKETBASE_URL || 'https://pb.4sk3.rs').replace(/\/$/, '');

async function pbRequest(path, options = {}) {
  const res = await fetch(`${BASE_URL}${path}`, {
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
    ...options,
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`PocketBase ${res.status}: ${text}`);
  }
  if (res.status === 204) return null;
  return res.json();
}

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
