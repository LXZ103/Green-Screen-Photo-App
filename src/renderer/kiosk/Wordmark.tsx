// The imagine logo itself (the shipped picture used as a mask), so screens and prints show the same mark. The second i is its red dot and base line.
// @ts-ignore vite asset import (url string)
import logoUrl from '../../../resources/logos/imagine-white.png?url'

export default function Wordmark({ size = 64, className = '' }: { size?: number; className?: string }) {
  const url = `url("${logoUrl}")`
  return <span className={`wordmark ${className}`} role="img" aria-label="imagine" style={{ fontSize: size, WebkitMaskImage: url, maskImage: url }} />
}
