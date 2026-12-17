// SupplyNaira constants. Celo mainnet only.
// Addresses verified against the Textile FX address book and the Loops
// House track page on 25 Nov 2026 (see HACK.md in the project notes).

export const CHAIN_ID = 42220; // Celo mainnet

export const USDT = {
  symbol: 'USDT',
  address: '0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e',
  decimals: 6,
};

export const CNGN = {
  symbol: 'cNGN',
  address: '0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f',
  decimals: 6,
};

export const TEXTILE_LIMIT_ORDER_REACTOR =
  '0xa9AA0a64769cBed4d3B1Ceb4Df01CdE915C235b3';

export const ERC8004_IDENTITY_REGISTRY =
  '0x8004A169FB4a3325136EB29fA0ceB6D2e539a432';

export const TEXTILE_API_BASE = 'https://api.textilecredit.com/v2';

export const DEFAULT_RPC_URL = 'https://forno.celo.org';

// Firm quotes on Textile FX v2 live ~60 seconds (docs, checked 25 Nov 2026).
export const FIRM_QUOTE_TTL_SECONDS = 60;
