// Kraken needs a nonce that always increases for a given API key, across every client that uses it.
// Microseconds (the scale Kraken's docs and most clients use): a seconds-based nonce is refused
// with "EAPI:Invalid nonce" as soon as the key has been used once by such a client.
let lastNonce = 0

export const getNewNonce = () => {
  lastNonce = Math.max(lastNonce + 1, Date.now() * 1000)
  return lastNonce
}

export default getNewNonce
