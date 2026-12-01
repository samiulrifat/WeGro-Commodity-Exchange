/** Whether a product trades: a paused one takes no new orders. */
export enum ProductStatus {
  ACTIVE = 'active',
  PAUSED = 'paused',
}

/**
 * What a quality limit measures. Each limit is a most a deposit may have;
 * a different limit is a different product, never a grade.
 */
export enum QualityMeasure {
  MOISTURE = 'MOISTURE',
  FOREIGN_MATTER = 'FOREIGN_MATTER',
  BROKEN_GRAINS = 'BROKEN_GRAINS',
  DAMAGED_GRAINS = 'DAMAGED_GRAINS',
  IMMATURE_GRAINS = 'IMMATURE_GRAINS',
  OTHER_VARIETIES = 'OTHER_VARIETIES',
  AFLATOXIN = 'AFLATOXIN',
}

/** How each measure is written: its unit, decimal places and highest value. */
export const MEASURES: Readonly<
  Record<
    QualityMeasure,
    {
      unit: '%' | 'ppb';
      decimals: number;
      max: number;
      label: string;
      labelBn: string;
    }
  >
> = {
  [QualityMeasure.MOISTURE]: {
    unit: '%',
    decimals: 1,
    max: 100,
    label: 'Moisture',
    labelBn: 'আর্দ্রতা',
  },
  [QualityMeasure.FOREIGN_MATTER]: {
    unit: '%',
    decimals: 1,
    max: 100,
    label: 'Foreign matter',
    labelBn: 'বিজাতীয় পদার্থ',
  },
  [QualityMeasure.BROKEN_GRAINS]: {
    unit: '%',
    decimals: 1,
    max: 100,
    label: 'Broken grains',
    labelBn: 'ভাঙা দানা',
  },
  [QualityMeasure.DAMAGED_GRAINS]: {
    unit: '%',
    decimals: 1,
    max: 100,
    label: 'Damaged grains',
    labelBn: 'ক্ষতিগ্রস্ত দানা',
  },
  [QualityMeasure.IMMATURE_GRAINS]: {
    unit: '%',
    decimals: 1,
    max: 100,
    label: 'Immature grains',
    labelBn: 'অপরিপক্ব দানা',
  },
  [QualityMeasure.OTHER_VARIETIES]: {
    unit: '%',
    decimals: 1,
    max: 100,
    label: 'Other varieties',
    labelBn: 'অন্য জাত',
  },
  [QualityMeasure.AFLATOXIN]: {
    unit: 'ppb',
    decimals: 0,
    max: 1000,
    label: 'Aflatoxin',
    labelBn: 'আফলাটক্সিন',
  },
};

/** A quality limit as stored and fingerprinted: the measure and its most, canonical. */
export interface QualityLimit {
  measure: QualityMeasure;
  max: string;
}
