const pricingService = require('../services/pricingService');
const { mockQuery, resetMocks } = require('./setup');

const stamp = new Date('2026-12-31T12:00:00Z');
const price = (id, unit_amount, currency) => ({ id, unit_amount, currency, active:true, type:'recurring', recurring:{interval:'month',interval_count:1},product:'prod_premium' });

describe('pricingService.syncRegionalPricesToStripe', () => {
  beforeEach(() => {
    resetMocks();
    pricingService.invalidateCache();
  });

  test('creates Stripe prices only for active overrides missing a stripe_price_id', async () => {
    const stripeClient = {
      prices: {
        create: jest.fn()
          .mockResolvedValueOnce(price('price_us_new', 2900, 'usd'))
          .mockResolvedValueOnce(price('price_gb_new', 2300, 'gbp')),
        retrieve: jest.fn().mockResolvedValue(price('price_ca_existing', 3500, 'cad')),
      },
    };

    mockQuery
      .mockResolvedValueOnce({
        rows: [
          { id: 1, country_code: 'US', price_cents: 2900, currency_code: 'USD', stripe_price_id: null, updated_at: stamp },
          { id: 2, country_code: 'CA', price_cents: 3500, currency_code: 'CAD', stripe_price_id: 'price_ca_existing', updated_at: stamp },
          { id: 3, country_code: 'GB', price_cents: 2300, currency_code: 'GBP', stripe_price_id: null, updated_at: stamp },
        ],
      })
      .mockResolvedValueOnce({ rows: [], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [], rowCount: 1 });

    const result = await pricingService.syncRegionalPricesToStripe({
      stripeClient,
      productId: 'prod_premium',
    });

    expect(stripeClient.prices.create).toHaveBeenCalledTimes(2);
    expect(stripeClient.prices.create).toHaveBeenNthCalledWith(1, expect.objectContaining({
      product: 'prod_premium',
      unit_amount: 2900,
      currency: 'usd',
      recurring: { interval: 'month' },
      nickname: 'OxSteed Premium US',
      metadata: expect.objectContaining({ country_code: 'US', pricing_override_id: '1' }),
    }));
    expect(stripeClient.prices.create).toHaveBeenNthCalledWith(2, expect.objectContaining({
      unit_amount: 2300,
      currency: 'gbp',
      nickname: 'OxSteed Premium GB',
    }));
    expect(mockQuery).toHaveBeenNthCalledWith(2, expect.stringContaining('UPDATE pricing_overrides'), ['price_us_new', 1, 2900, 'USD', null, stamp]);
    expect(mockQuery).toHaveBeenNthCalledWith(3, expect.stringContaining('UPDATE pricing_overrides'), ['price_gb_new', 3, 2300, 'GBP', null, stamp]);
    expect(result).toEqual({
      synced: 2,
      skipped: 1,
      failed: 0,
      results: [
        { country_code: 'US', status: 'synced', stripe_price_id: 'price_us_new' },
        { country_code: 'CA', status: 'skipped', reason: 'already_synced', stripe_price_id: 'price_ca_existing' },
        { country_code: 'GB', status: 'synced', stripe_price_id: 'price_gb_new' },
      ],
    });
  });

  test('a stale provider response cannot attach to changed regional terms; later rows still sync', async () => {
    mockQuery.mockResolvedValueOnce({rows:[{id:1,country_code:'US',price_cents:2900,currency_code:'USD',stripe_price_id:'price_old',updated_at:stamp}]}).mockResolvedValueOnce({rowCount:0});
    const stripeClient={prices:{retrieve:jest.fn().mockResolvedValue(price('price_old',100,'usd')),create:jest.fn().mockResolvedValue(price('price_new',2900,'usd'))}};
    const result=await pricingService.syncRegionalPricesToStripe({stripeClient,productId:'prod_premium'});
    expect(result).toMatchObject({synced:0,failed:1,results:[{status:'failed',reason:'pricing_version_changed'}]});
    expect(mockQuery.mock.calls[1][0]).toContain('updated_at = $6');
  });
  test('requires a configured Stripe client and product id', async () => {
    await expect(pricingService.syncRegionalPricesToStripe({
      stripeClient: null,
      productId: 'prod_premium',
    })).rejects.toThrow('Stripe client is not configured');

    await expect(pricingService.syncRegionalPricesToStripe({
      stripeClient: { prices: { create: jest.fn() } },
      productId: '',
    })).rejects.toThrow('STRIPE_PREMIUM_PRODUCT_ID is required');
  });
});
