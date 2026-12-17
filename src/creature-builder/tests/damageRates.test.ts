import { describe, it, expect } from 'vitest';
import { continuesIncrement, statesRate } from '@/creature-builder/logic/damageRates';

describe('statesRate', () => {
  it.each([
    ' per level',
    ' per level of the cryptid',
    ' per 2 levels possessed by the strigoi',
    ' per every two levels',
    ' per spell rank',
    ' per rank of the spell',
    ' for each level',
    ' for every 2 levels you have',
    ' for every level you have beyond 6th',
    ' for each spell rank above 3rd',
    ' for every rank of the amped psi cantrip'
  ])('reads "%s" straight after a damage clause as a rate', (after) => {
    expect(statesRate(after)).toBe(true);
  });

  it.each([' damage per level', ' fire damage per spell rank', ' Hit Points for each level', ' to the target per rank'])(
    'reads the rate past the few words "%s" opens with',
    (after) => {
      expect(statesRate(after)).toBe(true);
    }
  );

  it.each([
    ' per 5 feet of prevented movement',
    ' per square traversed',
    ' per action spent',
    ' per weapon damage die',
    ' per different creature it damaged',
    ' for each knife beyond the first',
    ' for every head it has beyond the first',
    ' for every squadmate',
    ' for each creature in the area'
  ])('reads "%s" as a count the damage scales beside', (after) => {
    expect(statesRate(after)).toBe(false);
  });

  it.each([
    ' per attack, regardless of whether the attack hits',
    ' each time they do',
    ' at the end of each of its turns',
    '. For each additional action you use',
    ', plus 1d6 damage for every level you have beyond 6th',
    ' fire damage plus 1d6 cold damage per level',
    ' to each creature in the area'
  ])('reads "%s" as no rate', (after) => {
    expect(statesRate(after)).toBe(false);
  });
});

describe('continuesIncrement', () => {
  it.each([
    'the damage increases by ',
    'the damage increases by 1d4 spirit damage and ',
    'the damage increases by 1d6 fire damage, 1d6 cold damage, and ',
    'Increase the damage of the breath weapon by '
  ])('reads a formula after "%s" as part of the increment', (before) => {
    expect(continuesIncrement(before)).toBe(true);
  });

  it.each([
    'the damage increases to ',
    'Its reach increases by 5 feet, and it deals ',
    'The damage increases by 1d6. The explosion also deals ',
    'It deals '
  ])('reads a formula after "%s" as a value of its own', (before) => {
    expect(continuesIncrement(before)).toBe(false);
  });
});
