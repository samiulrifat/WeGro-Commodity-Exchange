import { UnprocessableEntityException } from '@nestjs/common';
import { ErrorCode } from '../../common/errors/error-code';
import { type Problem, problem } from '../../common/errors/problem';
import { normaliseDecimal } from '../../common/text/measurements';
import type { Product } from '../products/entities/product.entity';
import {
  MEASURES,
  type QualityLimit,
  type QualityMeasure,
} from '../products/product.enums';
import { ChainState, type User } from '../users/entities/user.entity';
import { holdsRole, ParticipantStatus, Role } from '../users/roles';
import type { QualityReadingDto } from './dto/warehouse.dto';
import type { QualityReading } from './entities/warehouse-receipt.entity';

/** Intake, QC or re-check values as stored and fingerprinted. */
export interface IntakeValues {
  bagCount: number | null;
  moisturePercent: string | null;
  storageBay: string | null;
  notes: string | null;
}

/** Bags, moisture (one decimal place, 0-100), bay and notes in canonical form. */
export function intakeValues(
  dto: {
    bagCount?: number | null;
    moisturePercent?: unknown;
    storageBay?: string | null;
    notes?: string | null;
  },
  problems: Problem[],
): IntakeValues {
  let moisture: string | null = null;
  if (
    dto.moisturePercent !== undefined &&
    dto.moisturePercent !== null &&
    dto.moisturePercent !== ''
  ) {
    const m = normaliseDecimal(dto.moisturePercent, 1, 0, 100, {
      key: 'moisturePercent',
      label: 'Moisture',
      labelBn: 'আর্দ্রতা',
    });
    if (typeof m === 'string') moisture = m;
    else problems.push(m.problem);
  }
  return {
    bagCount: dto.bagCount ?? null,
    moisturePercent: moisture,
    storageBay: dto.storageBay ?? null,
    notes: dto.notes ?? null,
  };
}

/** A reading for each of the product's limits, each within it, in its order. */
export function checkReadings(
  product: Product,
  input: QualityReadingDto[],
  problems: Problem[],
): QualityReading[] {
  const limits = new Map<QualityMeasure, QualityLimit>(
    product.qualityLimits.map((l) => [l.measure, l]),
  );
  const found = new Map<QualityMeasure, string>();
  for (const r of input) {
    const def = MEASURES[r.measure];
    if (found.has(r.measure)) {
      problems.push(
        problem(
          ErrorCode.READING_REPEATED,
          `${def.label} is read more than once`,
          { measure: r.measure },
        ),
      );
      continue;
    }
    const limit = limits.get(r.measure);
    if (!limit) {
      problems.push(
        problem(
          ErrorCode.READING_NOT_LIMITED,
          `Product ${product.code} has no limit for ${def.label}`,
          { product: product.code, measure: r.measure },
        ),
      );
      continue;
    }
    const value = normaliseDecimal(r.value, def.decimals, 0, def.max, {
      key: `readings.${r.measure}`,
      label: def.label,
      labelBn: def.labelBn,
    });
    if (typeof value !== 'string') {
      problems.push(value.problem);
      continue;
    }
    found.set(r.measure, value);
    if (Number(value) > Number(limit.max)) {
      problems.push(
        problem(
          ErrorCode.READING_OVER_LIMIT,
          `${def.label} is ${value}, above this product's limit of ${limit.max}`,
          { measure: r.measure, value, max: limit.max },
        ),
      );
    }
  }
  for (const l of product.qualityLimits) {
    if (!found.has(l.measure) && !input.some((r) => r.measure === l.measure))
      problems.push(
        problem(
          ErrorCode.READING_MISSING,
          `A reading of ${MEASURES[l.measure].label} is needed`,
          { measure: l.measure },
        ),
      );
  }
  return product.qualityLimits
    .filter((l) => found.has(l.measure))
    .map((l) => ({ measure: l.measure, value: found.get(l.measure)! }));
}

export function invalid(problems: Problem[]) {
  return new UnprocessableEntityException({
    message: 'Some details are not valid',
    code: ErrorCode.INVALID_DETAILS,
    details: { problems },
  });
}

/** Who may deposit goods for a receipt: a verified seller, on the ledger. */
export function isDepositor(u: User | null): u is User {
  return (
    !!u &&
    holdsRole(u, Role.SELLER) &&
    u.status === ParticipantStatus.VERIFIED &&
    u.chainState === ChainState.CONFIRMED
  );
}
