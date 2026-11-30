/** Whether produce can be stored: perishables never get a warehouse receipt. */
export enum ProduceCategory {
  STORABLE_CROP = 'storable_crop',
  SPICE = 'spice',
  PERISHABLE = 'perishable',
}

export enum UnitKind {
  MASS = 'mass',
  VOLUME = 'volume',
  COUNT = 'count',
}

/** Catalog codes are stored on-chain as bytes32 strings: same rule as codeToBytes32. */
export const CODE_PATTERN = /^[A-Z0-9_-]{1,31}$/;
