import {
  bdDate,
  bdDayEnd,
  bdDayStart,
  bdLastDay,
  isPastDay,
} from '../../common/time/bd-dates';
import {
  intakeFingerprint,
  recheckFingerprint,
  siteFingerprint,
} from './warehouse.service';
import {
  qcFingerprint,
  qcWithdrawalFingerprint,
} from './quality-checks.service';
import { QualityMeasure } from '../products/product.enums';

describe('Bangladesh calendar days', () => {
  it('maps a last valid day to the ledger instant and back', () => {
    for (const day of [
      '2026-10-12',
      '2027-02-28',
      '2028-02-29',
      '2026-12-31',
    ]) {
      expect(bdLastDay(bdDayEnd(day))).toBe(day);
      expect(bdDayEnd(day) - bdDayStart(day)).toBe(86_400);
    }
  });

  it('is valid through the whole last day, by the given clock', () => {
    const end = bdDayEnd('2026-10-12') * 1000;
    expect(isPastDay('2026-10-12', new Date(end - 1000))).toBe(false);
    expect(isPastDay('2026-10-12', new Date(end))).toBe(true);
    expect(bdDate(new Date(end - 1000))).toBe('2026-10-12');
    expect(bdDate(new Date(end))).toBe('2026-10-13');
  });
});

describe('warehouse fingerprints', () => {
  const intake = {
    id: `0x${'ab'.repeat(32)}`,
    ownerId: '99999999-2222-4333-8444-555555555555',
    siteId: '11111111-2222-4333-8444-555555555555',
    produceCode: 'MAIZE',
    productCode: 'MAIZE-BOG' as string | null,
    readings: [{ measure: QualityMeasure.MOISTURE, value: '13.5' }],
    placements: [{ lot: 1, units: [1, 2, 3, 4, 5] }],
    originalQuantity: 5000,
    unitKg: 100,
    qualityCheckId: `0x${'ef'.repeat(32)}` as string | null,
    bagCount: 100,
    moisturePercent: '13.5',
    intakeDate: '2026-10-12',
    notes: null,
  };

  it('binds the intake record to the receipt and changes with any detail', () => {
    const h = intakeFingerprint(intake);
    expect(intakeFingerprint({ ...intake })).toBe(h);
    for (const change of [
      { originalQuantity: 5001 },
      { unitKg: 50 },
      { productCode: 'MAIZE-RNG' },
      { readings: [{ measure: QualityMeasure.MOISTURE, value: '13.6' }] },
      { placements: [{ lot: 2, units: [1, 2, 3, 4, 5] }] },
      { moisturePercent: '13.6' },
      { bagCount: null },
      { siteId: '11111111-2222-4333-8444-555555555556' },
      { ownerId: '99999999-2222-4333-8444-555555555556' },
      { id: `0x${'cd'.repeat(32)}` },
      { qualityCheckId: `0x${'ee'.repeat(32)}` },
    ]) {
      expect(intakeFingerprint({ ...intake, ...change })).not.toBe(h);
    }
  });

  it('binds a QC to its seller, site and inspector, and changes with any detail', () => {
    const qc = {
      id: `0x${'ef'.repeat(32)}`,
      siteId: intake.siteId,
      sellerId: intake.ownerId,
      productCode: 'MAIZE-BOG',
      produceCode: 'MAIZE',
      quantity: 5000,
      unitKg: 100,
      readings: intake.readings,
      bagCount: 100,
      moisturePercent: '13.5',
      notes: null,
      checkedOn: '2026-10-12',
      validUntil: '2026-10-18',
      inspectorId: '77777777-2222-4333-8444-555555555555',
    };
    const h = qcFingerprint(qc);
    for (const change of [
      { quantity: 5100 },
      { unitKg: 50 },
      { readings: [{ measure: QualityMeasure.MOISTURE, value: '13.6' }] },
      { validUntil: '2026-10-19' },
      { inspectorId: '77777777-2222-4333-8444-555555555556' },
    ]) {
      expect(qcFingerprint({ ...qc, ...change })).not.toBe(h);
    }
    expect(qcWithdrawalFingerprint(qc.id, 'wrong scale')).not.toBe(
      qcWithdrawalFingerprint(qc.id, 'wrong seller'),
    );
  });

  it('keeps sites, intakes and re-checks in separate domains', () => {
    const recheck = recheckFingerprint({
      receiptId: intake.id,
      readings: [],
      checkedOn: '2027-01-01',
      newExpiresOn: '2027-06-30',
      bagCount: 100,
      moisturePercent: '13.5',
      notes: null,
    });
    const site = siteFingerprint({
      id: intake.siteId,
      name: 'Bogura Central',
      districtCode: 'BOGURA',
      address: 'Shibganj road',
      storageType: 'warehouse' as never,
      capacityKg: null,
    });
    expect(new Set([recheck, site, intakeFingerprint(intake)]).size).toBe(3);
  });
});
