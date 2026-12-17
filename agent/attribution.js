// ERC-8021 attribution suffix (Schema 0), implemented directly from the
// spec as confirmed against live sources on 27 Nov 2026:
//
//   - celo-org/attribution-tags BUILDERS.md + sdk/src/index.ts:
//     the SDK's toDataSuffix(code) delegates to ox/erc8021
//     Attribution.toDataSuffix({ codes }) with Schema 0 as the default.
//   - wevm/ox src/erc8021/Attribution.ts, toDataSuffix (Schema 0):
//       suffix = codesHex || codesLength(1 byte) || schemaId(1 byte) || ercSuffix
//     where codesHex is the UTF-8 bytes of the comma-joined codes,
//     codesLength is the byte length of that field, schemaId = 0, and
//     ercSuffix is the 16-byte marker 0x80218021802180218021802180218021.
//     Worked example from the ox source:
//       toDataSuffix({ codes: ['baseapp', 'morpho'] })
//       = '0x626173656170702c6d6f7270686f0e0080218021802180218021802180218021'
//
// Codes must match /^[a-z0-9_]{1,32}$/ (the Celo SDK is stricter than the
// bare ERC: lowercase only, no spaces, no commas), and the comma-joined
// code field is capped at 255 bytes by the single length byte.
//
// NOTE: the v1 code appended the raw UTF-8 hex of the tag with no length
// byte, schema byte or marker. That is NOT a valid ERC-8021 suffix and
// indexers would not have read it. This module replaces it.

export const ERC8021_MARKER = '80218021802180218021802180218021';

const CODE_RE = /^[a-z0-9_]{1,32}$/;

function validateCodes(codes) {
  const arr = typeof codes === 'string' ? [codes] : [...codes];
  if (arr.length === 0) {
    throw new Error('Attribution: at least one code is required');
  }
  for (const c of arr) {
    if (typeof c !== 'string' || !CODE_RE.test(c)) {
      throw new Error(
        `Attribution: invalid code ${JSON.stringify(c)} - codes must match ` +
          '/^[a-z0-9_]{1,32}$/ (lowercase, digits, underscore; no spaces or commas)'
      );
    }
  }
  if (arr.join(',').length > 255) {
    throw new Error(
      'Attribution: combined codes exceed 255 bytes (comma-joined), the ERC-8021 length-byte cap'
    );
  }
  return arr;
}

/**
 * Encode one or more attribution codes as an ERC-8021 Schema 0 data
 * suffix (hex string with 0x prefix), exactly as ox/erc8021 does.
 */
export function buildAttributionSuffix(codes) {
  const arr = validateCodes(codes);
  const codesHex = Buffer.from(arr.join(','), 'utf8').toString('hex');
  const lengthByte = Buffer.from([arr.join(',').length]).toString('hex');
  const schemaByte = '00'; // Schema 0: canonical registry
  return `0x${codesHex}${lengthByte}${schemaByte}${ERC8021_MARKER}`;
}

/**
 * Append the ERC-8021 suffix for `codes` (a single code string or an
 * array) to calldata. The EVM ignores trailing bytes; indexers read the
 * suffix. Returns the tagged calldata hex string.
 */
export function appendAttributionSuffix(calldata, codes) {
  if (!/^0x(?:[0-9a-fA-F]{2})*$/.test(calldata ?? '')) {
    throw new Error('Calldata must be a 0x-prefixed even-length hex string');
  }
  const suffix = buildAttributionSuffix(codes);
  return calldata + suffix.slice(2);
}

/**
 * Decode an ERC-8021 Schema 0 suffix from the end of calldata.
 * Returns { codes, schemaId: 0 } or null when no valid suffix is present.
 * Mirrors ox/erc8021 Attribution.fromData for Schema 0.
 */
export function decodeAttribution(calldata) {
  if (!/^0x(?:[0-9a-fA-F]{2})*$/.test(calldata ?? '')) return null;
  const hex = calldata.slice(2).toLowerCase();
  const markerBytes = ERC8021_MARKER.length / 2; // 16
  // Minimum: marker (16) + schemaId (1) + length (1)
  if (hex.length / 2 < markerBytes + 2) return null;
  if (!hex.endsWith(ERC8021_MARKER)) return null;
  const schemaId = parseInt(hex.slice(-(markerBytes * 2) - 2, -(markerBytes * 2)), 16);
  if (schemaId !== 0) return null; // Schemas 1/2 are not decoded here
  const lengthHex = hex.slice(-(markerBytes * 2) - 4, -(markerBytes * 2) - 2);
  const codesLength = parseInt(lengthHex, 16);
  const codesEnd = hex.length - (markerBytes * 2) - 4;
  const codesStart = codesEnd - codesLength * 2;
  if (codesStart < 0) return null;
  const codesHex = hex.slice(codesStart, codesEnd);
  const codesString = Buffer.from(codesHex, 'hex').toString('utf8');
  const codes = codesString.length > 0 ? codesString.split(',') : [];
  if (codes.length === 0) return null;
  return { codes, schemaId };
}
