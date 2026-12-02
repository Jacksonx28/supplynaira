/**
 * ERC-8021 attribution suffix (Schema 0), TypeScript port of the agent's
 * proven src/attribution.js. Implemented directly from the spec as
 * confirmed against live sources on 27 Nov 2026:
 *
 *   suffix = codesHex || codesLength (1 byte) || schemaId (1 byte) || marker
 *
 * where codesHex is the UTF-8 bytes of the comma-joined codes and the
 * marker is the 16-byte value 80218021802180218021802180218021.
 * Worked example from the ox/erc8021 source:
 *   toDataSuffix({ codes: ['baseapp', 'morpho'] })
 *   = '0x626173656170702c6d6f7270686f0e0080218021802180218021802180218021'
 *
 * Codes must match /^[a-z0-9_]{1,32}$/ (the Celo SDK rule: lowercase only,
 * no spaces, no commas), and the comma-joined field is capped at 255
 * bytes by the single length byte. Browser-safe: no Node Buffer.
 */

export const ERC8021_MARKER = '80218021802180218021802180218021';

/** The product's own attribution code, carried on every counted swap. */
export const ATTRIBUTION_TAG = 'celo_c0228acc2fa8';

const CODE_PATTERN = /^[a-z0-9_]{1,32}$/;
const HEX_PATTERN = /^0x(?:[0-9a-fA-F]{2})*$/;

function utf8Bytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  bytes.forEach(byte => { hex += byte.toString(16).padStart(2, '0'); });
  return hex;
}

function hexToBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let index = 0; index < bytes.length; index++) {
    bytes[index] = parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

function validateCodes(codes: string | string[]): string[] {
  const list = typeof codes === 'string' ? [codes] : [...codes];
  if (list.length === 0) {
    throw new Error('Attribution needs at least one code.');
  }
  for (const code of list) {
    if (typeof code !== 'string' || !CODE_PATTERN.test(code)) {
      throw new Error(
        `Attribution code ${JSON.stringify(code)} is not valid. Codes use lowercase letters, digits and underscores only, up to 32 characters.`
      );
    }
  }
  if (utf8Bytes(list.join(',')).length > 255) {
    throw new Error('Attribution codes together exceed 255 bytes, the ERC-8021 length limit.');
  }
  return list;
}

/**
 * Encode one or more attribution codes as an ERC-8021 Schema 0 data
 * suffix (0x-prefixed hex), byte-identical to the agent-side encoding.
 */
export function buildAttributionSuffix(codes: string | string[]): string {
  const list = validateCodes(codes);
  const joined = list.join(',');
  const codesHex = bytesToHex(utf8Bytes(joined));
  const lengthByte = utf8Bytes(joined).length.toString(16).padStart(2, '0');
  const schemaByte = '00'; // Schema 0: canonical registry
  return `0x${codesHex}${lengthByte}${schemaByte}${ERC8021_MARKER}`;
}

/**
 * Append the ERC-8021 suffix for the given codes to calldata. The chain
 * ignores the trailing bytes; indexers read the suffix. Returns the
 * tagged calldata.
 */
export function appendAttributionSuffix(calldata: string, codes: string | string[]): string {
  if (typeof calldata !== 'string' || !HEX_PATTERN.test(calldata)) {
    throw new Error('Calldata must be a 0x-prefixed hex string with whole bytes.');
  }
  const suffix = buildAttributionSuffix(codes);
  return calldata + suffix.slice(2);
}

/**
 * Decode an ERC-8021 Schema 0 suffix from the end of calldata. Returns
 * the codes, or null when no valid suffix is present.
 */
export function decodeAttribution(calldata: string): { codes: string[]; schemaId: 0 } | null {
  if (typeof calldata !== 'string' || !HEX_PATTERN.test(calldata)) return null;
  const hex = calldata.slice(2).toLowerCase();
  const markerHexLength = ERC8021_MARKER.length; // 32 hex chars, 16 bytes
  if (hex.length < markerHexLength + 4) return null;
  if (!hex.endsWith(ERC8021_MARKER)) return null;
  const schemaId = parseInt(hex.slice(-markerHexLength - 2, -markerHexLength), 16);
  if (schemaId !== 0) return null; // Schemas 1 and 2 are not decoded here.
  const codesLength = parseInt(hex.slice(-markerHexLength - 4, -markerHexLength - 2), 16);
  const codesEnd = hex.length - markerHexLength - 4;
  const codesStart = codesEnd - codesLength * 2;
  if (codesStart < 0) return null;
  const codesHex = hex.slice(codesStart, codesEnd);
  const codesText = new TextDecoder().decode(hexToBytes(codesHex));
  const codes = codesText.length > 0 ? codesText.split(',') : [];
  if (codes.length === 0) return null;
  return { codes, schemaId: 0 };
}
