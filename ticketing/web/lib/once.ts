import { ApiFailure } from './api'

const newKey = (): string => { const a = new Uint8Array(16); crypto.getRandomValues(a); return [...a].map(b => b.toString(16).padStart(2, '0')).join('') }

/**
 * Sends a sale or a refund so that it is made only once, however often it is sent. Its key stays until the server says that it is spent:
 * after a lost answer the same one gets the first answer again, and one that staff changed meanwhile is refused if the first was made after all.
 * What comes after that has a new key, even when it looks the same.
 * A screen keeps one of these: const [once] = useState(sendOnce)
 */
export function sendOnce(): <T>(send: (key: string) => Promise<T>) => Promise<T> {
  let key = ''
  return async send => {
    key ||= newKey()
    try {
      const answer = await send(key)
      key = ''
      return answer
    } catch (e) {
      // any other no leaves the key free on the server, and says nothing about a try before it whose answer got lost
      if (e instanceof ApiFailure && ['sale_made', 'refund_made'].includes(e.code)) key = ''
      throw e
    }
  }
}
