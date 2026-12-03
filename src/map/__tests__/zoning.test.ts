import { describe, expect, it } from 'vitest';
import { resolveSingaporeZone } from '../zoning';

describe('Singapore Corridor District Zoning', () => {
  it('classifies key Singapore MRT neighborhoods into authentic urban zones', () => {
    // Raffles Place -> CBD Financial Core
    expect(resolveSingaporeZone(103.8515, 1.2839).zoneType).toBe('cbd-financial');

    // Toa Payoh & Punggol -> HDB Heartlands
    expect(resolveSingaporeZone(103.8475, 1.3326).zoneType).toBe('hdb-heartland');
    expect(resolveSingaporeZone(103.9023, 1.4052).zoneType).toBe('hdb-heartland');

    // Chinatown & Little India -> Heritage Shophouse Conservation
    expect(resolveSingaporeZone(103.8435, 1.2844).zoneType).toBe(
      'heritage-conservation'
    );
    expect(resolveSingaporeZone(103.8492, 1.3068).zoneType).toBe(
      'heritage-conservation'
    );

    // Orchard -> Orchard Commercial Belt
    expect(resolveSingaporeZone(103.8322, 1.3040).zoneType).toBe('orchard-civic');

    // Holland Village & Botanic Gardens -> Condo & Greenbelt
    expect(resolveSingaporeZone(103.7964, 1.3122).zoneType).toBe('condo-greenbelt');
    expect(resolveSingaporeZone(103.8150, 1.3221).zoneType).toBe('condo-greenbelt');

    // one-north -> Tech & Business Park
    expect(resolveSingaporeZone(103.7874, 1.2998).zoneType).toBe('tech-business');
  });
});
