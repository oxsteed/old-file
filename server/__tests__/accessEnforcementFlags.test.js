'use strict';
// D-1281 (G4-2): keep enforce. Shadow is retired for investor and
// franchise access: a shadow value must enforce, so an uninvited user can
// never reach investor reporting or territory operations on a log-and-allow
// path. 'off' stays the explicit rollback and any other value falls back
// to enforce. The helper family keeps shadow (out of scope for G4-2).
const flags = require('../services/access/flags');

describe('G4-2: investor and franchise enforcement stay on', () => {
  const OLD_INVESTOR = process.env.ACCESS_INVESTOR_ENFORCEMENT;
  const OLD_FRANCHISE = process.env.ACCESS_FRANCHISE_ENFORCEMENT;
  const OLD_HELPER = process.env.ACCESS_HELPER_ENFORCEMENT;
  afterEach(() => {
    if (OLD_INVESTOR === undefined) delete process.env.ACCESS_INVESTOR_ENFORCEMENT;
    else process.env.ACCESS_INVESTOR_ENFORCEMENT = OLD_INVESTOR;
    if (OLD_FRANCHISE === undefined) delete process.env.ACCESS_FRANCHISE_ENFORCEMENT;
    else process.env.ACCESS_FRANCHISE_ENFORCEMENT = OLD_FRANCHISE;
    if (OLD_HELPER === undefined) delete process.env.ACCESS_HELPER_ENFORCEMENT;
    else process.env.ACCESS_HELPER_ENFORCEMENT = OLD_HELPER;
  });

  test.each([
    ['shadow', 'enforce'],
    ['off', 'off'],
    ['enforce', 'enforce'],
    ['bogus', 'enforce'],
    [undefined, 'enforce'],
  ])('investor enforcement %s maps to %s', (value, expected) => {
    if (value === undefined) delete process.env.ACCESS_INVESTOR_ENFORCEMENT;
    else process.env.ACCESS_INVESTOR_ENFORCEMENT = value;
    expect(flags.investorEnforcement()).toBe(expected);
  });

  test.each([
    ['shadow', 'enforce'],
    ['off', 'off'],
    ['enforce', 'enforce'],
    ['bogus', 'enforce'],
    [undefined, 'enforce'],
  ])('franchise enforcement %s maps to %s', (value, expected) => {
    if (value === undefined) delete process.env.ACCESS_FRANCHISE_ENFORCEMENT;
    else process.env.ACCESS_FRANCHISE_ENFORCEMENT = value;
    expect(flags.franchiseEnforcement()).toBe(expected);
  });

  test('helper shadow is untouched (out of scope for G4-2)', () => {
    process.env.ACCESS_HELPER_ENFORCEMENT = 'shadow';
    expect(flags.helperEnforcement()).toBe('shadow');
  });
});
