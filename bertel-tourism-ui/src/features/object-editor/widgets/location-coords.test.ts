import { parseCoordString, parseMainGpsPair } from '../../../lib/location-gps';
import { formatCoordString } from './location-coords';

describe('location-coords', () => {
  it('parses comma and dot decimals', () => {
    expect(parseCoordString('-21,130568')).toBeCloseTo(-21.130568);
    expect(parseCoordString('55.536384')).toBeCloseTo(55.536384);
  });

  it('distinguishes an empty draft from a malformed or partial coordinate pair', () => {
    expect(parseMainGpsPair('', ' ')).toEqual({ status: 'missing' });
    expect(parseMainGpsPair('-21.2', '')).toEqual({ status: 'invalid' });
    expect(parseMainGpsPair('-21.2 km', '55.5')).toEqual({ status: 'invalid' });
    expect(parseMainGpsPair('91', '55.5')).toEqual({ status: 'invalid' });
    expect(parseMainGpsPair('0', '181')).toEqual({ status: 'invalid' });
    expect(parseMainGpsPair('0,0', '0.0')).toEqual({ status: 'invalid' });
    expect(parseMainGpsPair('0', '55.5')).toEqual({ status: 'valid', latitude: 0, longitude: 55.5 });
    expect(parseMainGpsPair('-21,2', '55.5')).toEqual({ status: 'valid', latitude: -21.2, longitude: 55.5 });
  });

  it('formats to six decimals', () => {
    expect(formatCoordString(-21.13)).toBe('-21.130000');
  });
});
