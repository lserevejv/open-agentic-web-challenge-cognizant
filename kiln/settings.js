// Kiln runtime: the visitor's router profile (MVP section 4).
// By default the profile (including any key) lives only in memory for this
// tab. If the visitor ticks "remember on this device" it is kept in this
// origin's localStorage. The visitor can delete it at any time.
// SPDX-License-Identifier: Apache-2.0

export const STORAGE_KEY = 'kiln.router.v1';
let memoryProfile = null;

function storage() {
  try { return globalThis.localStorage || null; } catch { return null; }
}

export function loadProfile() {
  if (memoryProfile) return { ...memoryProfile };
  const s = storage();
  if (!s) return null;
  try {
    const raw = s.getItem(STORAGE_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw);
    if (!p || typeof p !== 'object') return null;
    memoryProfile = { ...p, remember: true };
    return { ...memoryProfile };
  } catch {
    return null;
  }
}

/**
 * @param {{preset: string, baseUrl?: string, model?: string, apiKey?: string, remember?: boolean}} profile
 */
export function saveProfile(profile) {
  memoryProfile = { ...profile };
  const s = storage();
  if (!s) return;
  if (profile.remember) s.setItem(STORAGE_KEY, JSON.stringify({ ...profile, remember: true }));
  else s.removeItem(STORAGE_KEY);
}

export function deleteProfile() {
  memoryProfile = null;
  const s = storage();
  try { s?.removeItem(STORAGE_KEY); } catch { /* ignore */ }
}
