const RECOVERY_KEY = 'pascualinga:chunk-recovery-at';
const RECOVERY_COOLDOWN_MS = 60_000;

export function isChunkLoadError(error) {
  const message = String(error?.message || error || '');
  return error?.name === 'ChunkLoadError'
    || /loading (?:css )?chunk [\w-]+ failed|failed to fetch dynamically imported module|importing a module script failed/i.test(message);
}

// An open tab may still reference hashed assets from the previous deployment.
// Reload the current page once; never clear authentication or loop on outages.
export function recoverChunkLoadError(error) {
  if (!isChunkLoadError(error) || typeof window === 'undefined') return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  try {
    const now = Date.now();
    const lastAttempt = Number(window.sessionStorage.getItem(RECOVERY_KEY));
    if (lastAttempt > 0 && now - lastAttempt < RECOVERY_COOLDOWN_MS) return false;
    window.sessionStorage.setItem(RECOVERY_KEY, String(now));
    window.location.reload();
    return true;
  } catch (_) {
    // Storage can be blocked. Keep the manual Reload action available instead.
    return false;
  }
}
