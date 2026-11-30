import {
  type MeasurementDefinition,
  normaliseDecimal,
  normaliseMeasurements,
} from './measurements';

describe('measurements', () => {
  const def = (
    over: Partial<MeasurementDefinition> = {},
  ): MeasurementDefinition => ({
    key: 'plant_height',
    label: 'Plant height',
    labelBn: 'উচ্চতা',
    unit: 'cm',
    min: 0,
    max: 500,
    decimals: 1,
    required: true,
    ...over,
  });

  it('gives every reading one canonical text form', () => {
    for (const input of [12.5, '12.5', '12.50', ' 12.5 ']) {
      expect(normaliseMeasurements({ plant_height: input }, [def()])).toEqual({
        values: { plant_height: '12.5' },
        problems: [],
      });
    }
    expect(normaliseMeasurements({ plant_height: 12 }, [def()]).values).toEqual(
      { plant_height: '12.0' },
    );
    expect(
      normaliseMeasurements({ plant_height: '7' }, [def({ decimals: 0 })])
        .values,
    ).toEqual({
      plant_height: '7',
    });
  });

  it('checks range exactly, including at the bounds', () => {
    expect(
      normaliseMeasurements({ plant_height: '500.0' }, [def()]).problems,
    ).toEqual([]);
    expect(
      normaliseMeasurements({ plant_height: '500.1' }, [def()]).problems,
    ).toHaveLength(1);
    expect(
      normaliseMeasurements({ plant_height: '-0.1' }, [def()]).problems,
    ).toHaveLength(1);
    expect(
      normaliseMeasurements({ t: '-5' }, [
        def({ key: 't', min: -10, max: 0, decimals: 0 }),
      ]).problems,
    ).toEqual([]);
    expect(
      normaliseMeasurements({ t: '-11' }, [
        def({ key: 't', min: -10, max: 0, decimals: 0 }),
      ]).problems,
    ).toHaveLength(1);
  });

  it('rejects extra decimals, non-numbers, unknown keys and missing required readings', () => {
    const r = normaliseMeasurements(
      { plant_height: '12.55', colour: 'green' },
      [def(), def({ key: 'leaves', decimals: 0 })],
    );
    // Each with its code and values, and the label in both languages.
    expect(r.problems).toEqual([
      {
        code: 'MEASUREMENT_UNKNOWN',
        message: 'colour: not a measurement asked for here',
        details: { key: 'colour' },
      },
      {
        code: 'MEASUREMENT_NOT_A_NUMBER',
        message: 'plant_height: must be a number with at most 1 decimal places',
        details: {
          key: 'plant_height',
          label: def().label,
          labelBn: def().labelBn,
          decimals: 1,
        },
      },
      expect.objectContaining({
        code: 'MEASUREMENT_REQUIRED',
        details: expect.objectContaining({ key: 'leaves' }) as object,
      }),
    ]);
    for (const bad of ['1e3', 'NaN', '', '12,5', true, {}]) {
      const out = normaliseMeasurements({ plant_height: bad }, [def()]);
      expect(out.values).toEqual({});
    }
    expect(normaliseMeasurements({}, [def({ required: false })])).toEqual({
      values: {},
      problems: [],
    });
  });
});

describe('one decimal value', () => {
  const field = { key: 'moisture', label: 'Moisture', labelBn: 'আর্দ্রতা' };

  it('gives its canonical form, or the problem with the field named', () => {
    expect(normaliseDecimal('13.25', 2, 0, 100, field)).toBe('13.25');
    expect(normaliseDecimal(13, 1, 0, 100, field)).toBe('13.0');
    expect(normaliseDecimal('100.1', 1, 0, 100, field)).toEqual({
      problem: expect.objectContaining({
        code: 'MEASUREMENT_ABOVE_MAX',
        details: expect.objectContaining({
          key: 'moisture',
          max: 100,
        }) as object,
      }) as object,
    });
    expect(normaliseDecimal('', 1, 0, 100, field)).toEqual({
      problem: expect.objectContaining({
        code: 'MEASUREMENT_REQUIRED',
      }) as object,
    });
  });
});
