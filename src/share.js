import { deflateSync, inflateSync, strFromU8, strToU8 } from 'fflate'

// Encodes a string for a share link, deflated and as Base64.
export function encode(string) {
  return btoa(strFromU8(deflateSync(strToU8(string)), true))
}

export function decode(string) {
  const bytes = inflateSync(strToU8(atob(string), true))
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    // Links from before 2027 hold one byte per character instead of UTF-8:
    return strFromU8(bytes, true)
  }
}
