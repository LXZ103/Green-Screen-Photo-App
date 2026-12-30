// The kiosk's key lives on the screen itself, in the browser's own storage, and nowhere else: nobody is ever shown it.
// Nothing a guest types is ever stored here.

export interface StoredDevice { id: string; token: string; name: string }

const KEY = 'is_kiosk'

export function loadDevice(): StoredDevice | null {
  try {
    const d = JSON.parse(localStorage.getItem(KEY) || 'null') as Partial<StoredDevice> | null
    return d && typeof d.id === 'string' && typeof d.token === 'string' ? { id: d.id, token: d.token, name: typeof d.name === 'string' ? d.name : '' } : null
  } catch { return null }
}

/** false when the browser will not keep it (private browsing): a kiosk that forgets its key on restart is no use */
export function saveDevice(device: StoredDevice): boolean {
  try { localStorage.setItem(KEY, JSON.stringify(device)); return loadDevice()?.token === device.token } catch { return false }
}

export function clearDevice(): void {
  try { localStorage.removeItem(KEY) } catch { /* nothing was kept */ }
}
