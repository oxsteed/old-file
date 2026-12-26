'use strict';

const { mockQuery, resetMocks } = require('./setup');
const {
  getCatalog,
  parseCatalogQuery,
  parseEntity,
  saveEntity,
  bulkTransition,
  removeEntity,
  catalogReviewIssues,
  buildCatalogReviewSummary,
} = require('../services/directCatalogService');
const { createDraft } = require('../services/directCatalogAI');

const completeName = {
  en: 'Ceiling Fan Installation',
  es: 'Instalación de ventiladores de techo',
  fr: 'Installation de ventilateur de plafond',
  ht: 'Enstalasyon vantilatè plafon',
  ar: 'تركيب مروحة سقف',
};

const completeDescription = {
  en: 'Ceiling fan installation for ceilings.',
  es: 'Instalación de ventiladores de techo.',
  fr: 'Installation de ventilateurs de plafond.',
  ht: 'Enstalasyon vantilatè plafon.',
  ar: 'تركيب مراوح السقف.',
};

beforeEach(() => resetMocks());

describe('Direct catalog', () => {
  test('allows incomplete drafts but blocks incomplete published records', () => {
    const draft = parseEntity('tool', {
      slug: 'new-tool',
      nameI18n: { en: 'New tool' },
      descriptionI18n: { en: 'A useful tool.' },
    });

    expect(draft.isPublished).toBe(false);
    expect(() => parseEntity('tool', {
      slug: 'new-tool',
      nameI18n: { en: 'New tool' },
      descriptionI18n: { en: 'A useful tool.' },
      isPublished: true,
    })).toThrow(/requires values for/);
  });

  test('normalizes an optional tool category slug', () => {
    const result = parseEntity('tool', {
      slug: 'impact driver',
      categorySlug: 'Electrical',
      nameI18n: completeName,
      descriptionI18n: completeDescription,
    });

    expect(result.categorySlug).toBe('electrical');
  });

  test('normalizes safe service fields and preserves all published locales', () => {
    const result = parseEntity('service', {
      slug: 'ceiling fan installation',
      categoryId: 'category-1',
      nameI18n: completeName,
      descriptionI18n: completeDescription,
      priceCents: '7500',
      availabilityDays: ['Monday', 'Monday', 'Thursday'],
      iconKey: 'arbitrary-icon',
      isPublished: true,
    });

    expect(result.slug).toBe('ceiling-fan-installation');
    expect(result.priceCents).toBe(7500);
    expect(result.availabilityDays).toEqual(['Monday', 'Thursday']);
    expect(result.iconKey).toBe('wrench');
    expect(result.nameI18n).toEqual(completeName);
  });

  test('flags incomplete or unsafe admin catalog records for review', () => {
    const issues = catalogReviewIssues({
      id: 'tool-1',
      name_i18n: { en: 'Impact driver' },
      description_i18n: { en: 'A driver.' },
      category_slug: null,
      availability_days: [],
      lifecycle_status: 'live',
      is_active: true,
      is_published: true,
      is_operationally_available: false,
    }, 'tool');

    expect(issues).toEqual(expect.arrayContaining([
      'missing_name_es',
      'missing_description_es',
      'missing_availability',
      'missing_service_area',
      'live_not_operational',
      'missing_tool_category',
    ]));
  });

  test('summarizes review flags by entity without hiding clean records', () => {
    const summary = buildCatalogReviewSummary({
      categories: [{ id: 'cat-1', reviewIssues: [] }],
      services: [{ id: 'svc-1', reviewIssues: ['missing_name_ar'] }, { id: 'svc-2', reviewIssues: [] }],
      tools: [{ id: 'tool-1', reviewIssues: ['missing_tool_category'] }],
    });

    expect(summary).toEqual(expect.objectContaining({ total: 4, needsReview: 2, clean: 2 }));
    expect(summary.byEntity.services).toEqual({ total: 2, needsReview: 1, clean: 1 });
    expect(summary.issueCounts).toEqual({ missing_name_ar: 1, missing_tool_category: 1 });
  });

  test('requires an audit reason for bulk lifecycle transitions', async () => {
    await expect(bulkTransition('service', ['svc-1'], 'paused', 'admin-1')).rejects.toMatchObject({
      statusCode: 400,
      message: 'A reason is required for lifecycle transitions',
    });
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('blocks category archive while live services remain', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // BEGIN
      .mockResolvedValueOnce({ rows: [{ lifecycle_status: 'live' }], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [{ id: 'svc-1', lifecycle_status: 'live' }], rowCount: 1 });

    await expect(removeEntity('category', 'cat-1', 'admin-1')).rejects.toMatchObject({
      statusCode: 400,
      code: 'category_has_live_children',
    });
    expect(mockQuery.mock.calls.some(([sql]) => /UPDATE direct_catalog_categories/.test(sql))).toBe(false);
    expect(mockQuery.mock.calls.some(([sql]) => sql === 'ROLLBACK')).toBe(true);
  });

  test('public catalog output excludes admin flags and localizes records', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ inventory_count: '1', category_service_count: '1', category_available_service_count: '1', category_visible_service_count: '1', id: 'cat-1', slug: 'electrical', name_i18n: { en: 'Electrical', es: 'Electricidad' }, icon_key: 'zap', sort_order: 1, is_active: true, is_published: true }], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [{ id: 'svc-1', category_id: 'cat-1', slug: 'fan', name_i18n: { en: 'Fan', es: 'Ventilador' }, description_i18n: { en: 'Install fan.', es: 'Instalar ventilador.' }, price_cents: 7500, currency_code: 'USD', availability_days: ['Monday'], sort_order: 1, is_active: true, is_published: true }], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [{ id: 'tool-1', slug: 'drill', category_slug: 'carpentry', name_i18n: { en: 'Drill', es: 'Taladro' }, description_i18n: { en: 'Power drill.', es: 'Taladro eléctrico.' }, icon_key: 'drill', availability_days: ['Monday'], sort_order: 1, is_active: true, is_published: true }], rowCount: 1 });

    const catalog = await getCatalog({ locale: 'es' });

    expect(catalog.categories[0]).toEqual(expect.objectContaining({ id: 'cat-1', name: 'Electricidad', iconKey: 'zap' }));
    expect(catalog.categories[0].services[0]).toEqual(expect.objectContaining({ name: 'Ventilador', description: 'Instalar ventilador.', priceCents: 7500 }));
    expect(catalog.tools[0]).toEqual(expect.objectContaining({ name: 'Taladro', description: 'Taladro eléctrico.', categorySlug: 'carpentry' }));
    expect(catalog.categories[0]).not.toHaveProperty('isPublished');
    expect(catalog.tools[0]).not.toHaveProperty('isActive');
  });

  test('does not bind unused locale parameters on the unbounded catalog query', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [], rowCount: 0 })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 });

    await getCatalog({ locale: 'ar' });

    expect(mockQuery.mock.calls[1][0]).not.toMatch(/\$1/);
    expect(mockQuery.mock.calls[1][1]).toEqual([]);
  });

  test('marks categories without live inventory as coming soon and live unavailable services as non-requestable', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [
        { inventory_count: '1', category_service_count: '1', category_available_service_count: '0', category_visible_service_count: '1', id: 'cat-1', slug: 'electrical', name_i18n: { en: 'Electrical' }, icon_key: 'zap', sort_order: 1, lifecycle_status: 'live', is_active: true, is_published: true },
        { inventory_count: '0', category_service_count: '0', category_available_service_count: '0', category_visible_service_count: '0', id: 'cat-2', slug: 'plumbing', name_i18n: { en: 'Plumbing' }, icon_key: 'droplets', sort_order: 2, lifecycle_status: 'live', is_active: true, is_published: true },
      ], rowCount: 2 })
      .mockResolvedValueOnce({ rows: [{ id: 'svc-1', category_id: 'cat-1', slug: 'fan', name_i18n: { en: 'Fan' }, description_i18n: { en: 'Install fan.' }, price_cents: null, currency_code: 'USD', available_days: ['Monday'], lifecycle_status: 'live', is_operationally_available: false, is_active: true }], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [] });

    const catalog = await getCatalog({ locale: 'en' });

    expect(catalog.categories[0]).toEqual(expect.objectContaining({ lifecycleStatus: 'live', liveServiceCount: 1, availableServiceCount: 0 }));
    expect(catalog.categories[0].services[0]).toEqual(expect.objectContaining({ lifecycleStatus: 'live', isOperationallyAvailable: false, requestable: false }));
    expect(catalog.categories[1]).toEqual(expect.objectContaining({ lifecycleStatus: 'coming_soon', liveServiceCount: 0, availableServiceCount: 0 }));
  });

  test('supports bounded localized service search without losing category totals', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ inventory_count: '8', category_service_count: '5', category_available_service_count: '4', category_visible_service_count: '5', id: 'cat-1', slug: 'electrical', name_i18n: { en: 'Electrical' }, icon_key: 'zap', sort_order: 1, lifecycle_status: 'live', is_active: true, is_published: true }], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [{ id: 'svc-2', category_id: 'cat-1', slug: 'fan-service-2', name_i18n: { en: 'Fan Service' }, description_i18n: { en: 'Install a fan.' }, price_cents: null, currency_code: 'USD', available_days: ['Monday'], lifecycle_status: 'live', is_operationally_available: true, is_active: true, service_rank: '1' }], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 });

    const catalog = await getCatalog({ ...parseCatalogQuery({ category: 'Electrical', q: 'fan', limit: '2', offset: '1' }) });

    expect(catalog.servicePagination).toEqual({ categorySlug: 'electrical', search: 'fan', limit: 2, offset: 1 });
    expect(catalog.categories[0]).toEqual(expect.objectContaining({ liveServiceCount: 5, availableServiceCount: 4 }));
    expect(catalog.categories[0].services).toHaveLength(1);
    expect(mockQuery.mock.calls[0][1]).toEqual(['en', 'electrical', '%fan%']);
    expect(mockQuery.mock.calls[0][0]).toContain('COUNT(*) FILTER');
    expect(mockQuery.mock.calls[1][1]).toEqual(['en', 'electrical', '%fan%', 1, 3]);
    expect(mockQuery.mock.calls[1][0]).toContain('ROW_NUMBER() OVER');
  });

  test('scopes supporting tools to the selected relational category', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ inventory_count: '1', category_service_count: '1', category_available_service_count: '1', category_visible_service_count: '1', id: 'cat-1', slug: 'electrical', name_i18n: { en: 'Electrical' }, icon_key: 'zap', sort_order: 1, lifecycle_status: 'live', is_active: true, is_published: true }], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 })
      .mockResolvedValueOnce({ rows: [{ id: 'tool-1', slug: 'circuit-tester', category_slug: 'electrical', name_i18n: { en: 'Circuit Tester' }, description_i18n: { en: 'Electrical tester.' }, availability_days: ['Monday'], lifecycle_status: 'live', is_active: true, is_published: true }], rowCount: 1 });

    const catalog = await getCatalog({ categorySlug: 'electrical', serviceLimit: 24 });

    expect(catalog.tools).toHaveLength(1);
    expect(catalog.tools[0].categorySlug).toBe('electrical');
    expect(mockQuery.mock.calls[2][0]).toContain('t.category_slug = $1');
    expect(mockQuery.mock.calls[2][1]).toEqual(['electrical']);
  });

  test('supports bounded localized tool directories without returning services', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ inventory_count: '1', category_service_count: '1', category_available_service_count: '1', category_visible_service_count: '1', id: 'cat-1', slug: 'electrical', name_i18n: { en: 'Electrical' }, icon_key: 'zap', sort_order: 1, lifecycle_status: 'live', is_active: true, is_published: true }], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 })
      .mockResolvedValueOnce({ rows: [{ id: 'tool-1', category_slug: 'electrical', slug: 'drill', name_i18n: { en: 'Drill' }, description_i18n: { en: 'Power drill.' }, availability_days: ['Monday'], lifecycle_status: 'live', is_operationally_available: true, is_active: true, is_published: true, tool_total_count: '3', tool_rank: '0' }], rowCount: 1 });

    const catalog = await getCatalog({ ...parseCatalogQuery({ view: 'tools', category: 'Electrical', q: 'drill', limit: '1', offset: '0' }) });

    expect(catalog.categories[0].services).toEqual([]);
    expect(catalog.categories[0]).toMatchObject({ lifecycleStatus: 'live', liveServiceCount: 1 });
    expect(catalog.tools).toHaveLength(1);
    expect(catalog.toolPagination).toEqual({ categorySlug: 'electrical', search: 'drill', limit: 1, offset: 0, total: 3 });
    expect(mockQuery.mock.calls[2][1]).toEqual(['en', '%drill%', 'electrical', 0, 1]);
    expect(mockQuery.mock.calls[2][0]).toContain('tool_total_count');
  });

  test('binds no params to the inactive view placeholder query', async () => {
    // Regression: PostgreSQL rejects a bind when the placeholder
    // ('SELECT NULL::text AS id WHERE FALSE') receives the other view's params,
    // which 500d every tools/services directory request with a category or pagination.
    mockQuery.mockResolvedValue({ rows: [], rowCount: 0 });

    await getCatalog({ ...parseCatalogQuery({ view: 'tools', category: 'Electrical', limit: '24', offset: '0' }) });

    expect(mockQuery.mock.calls[1][0]).toContain('WHERE FALSE');
    expect(mockQuery.mock.calls[1][1]).toEqual([]);

    mockQuery.mockClear();
    mockQuery.mockResolvedValue({ rows: [], rowCount: 0 });

    await getCatalog({ ...parseCatalogQuery({ view: 'services', category: 'Electrical', limit: '24', offset: '0' }) });

    expect(mockQuery.mock.calls[2][0]).toContain('WHERE FALSE');
    expect(mockQuery.mock.calls[2][1]).toEqual([]);
  });

  test.each([0, 1, 99])('preserves global filtered counts and category lifecycle independent of service page offset %s', async (offset) => {
    const categories = [
      { id: 'cat-1', slug: 'electrical', lifecycle_status: 'live', inventory_count: '6', category_service_count: '2', category_available_service_count: '1', category_visible_service_count: '2' },
      { id: 'cat-2', slug: 'plumbing', lifecycle_status: 'live', inventory_count: '7', category_service_count: '3', category_available_service_count: '2', category_visible_service_count: '3' },
      { id: 'cat-3', slug: 'carpentry', lifecycle_status: 'live', inventory_count: '1', category_service_count: '0', category_available_service_count: '0', category_visible_service_count: '0' },
      { id: 'cat-4', slug: 'painting', lifecycle_status: 'live', inventory_count: '0', category_service_count: '0', category_available_service_count: '0', category_visible_service_count: '0' },
    ];
    mockQuery
      .mockResolvedValueOnce({ rows: categories })
      .mockResolvedValueOnce({ rows: offset === 99 ? [] : [{ id: 'service-' + offset, slug: 'fan-' + offset, category_id: offset === 0 ? 'cat-1' : 'cat-2', lifecycle_status: 'live', is_operationally_available: true }] })
      .mockResolvedValueOnce({ rows: [] });
    const catalog = await getCatalog({ ...parseCatalogQuery({ view: 'services', q: 'fan', limit: '1', offset }) });
    expect(catalog.servicePagination).toMatchObject({ total: 5, offset, limit: 1 });
    expect(catalog.categories.map(c => [c.lifecycleStatus, c.visibleServiceCount])).toEqual([['live', 2], ['live', 3], ['live', 0], ['coming_soon', 0]]);
    expect(catalog.categories.flatMap(c => c.services)).toHaveLength(offset === 99 ? 0 : 1);
    expect(mockQuery.mock.calls[0][1]).toEqual(['en', '%fan%']);
    expect(mockQuery.mock.calls[1][1]).toEqual(['en', '%fan%', offset, offset + 1]);
  });

  test.each([3, 0])('tools out-of-range metadata returns total %s without phantom item or false lifecycle', async (total) => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 'cat-1', slug: 'electrical', lifecycle_status: 'live', inventory_count: '8', category_service_count: '8', category_available_service_count: '6', category_visible_service_count: '8' }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: null, tool_total_count: String(total) }] });
    const catalog = await getCatalog({ ...parseCatalogQuery({ view: 'tools', category: 'electrical', q: 'drill', limit: '1', offset: '99' }) });
    expect(catalog.toolPagination).toMatchObject({ total, offset: 99, limit: 1 });
    expect(catalog.tools).toEqual([]);
    expect(catalog.categories[0]).toMatchObject({ lifecycleStatus: 'live', liveServiceCount: 8, services: [] });
    expect(mockQuery.mock.calls[0][1]).toEqual([]);
    expect(mockQuery.mock.calls[1][1]).toEqual([]);
    expect(mockQuery.mock.calls[2][1]).toEqual(['en', '%drill%', 'electrical', 99, 100]);
    expect(mockQuery.mock.calls[2][0]).toContain('LEFT JOIN tool_page ON TRUE');
  });

  test('rejects unsafe catalog pagination values', () => {
    expect(() => parseCatalogQuery({ limit: '0' })).toThrow(/limit must be between/);
    expect(() => parseCatalogQuery({ limit: '101' })).toThrow(/limit must be between/);
    expect(() => parseCatalogQuery({ offset: '-1' })).toThrow(/offset must be a whole number/);
    expect(() => parseCatalogQuery({ offset: '1' })).toThrow(/offset requires limit/);
  });

  test('requires the lifecycle path for customer-visible records', () => {
    expect(() => parseEntity('service', {
      slug: 'fan',
      categoryId: 'category-1',
      nameI18n: completeName,
      descriptionI18n: completeDescription,
      lifecycleStatus: 'not-a-phase',
    })).toThrow(/lifecycleStatus must be one of/);

    const planned = parseEntity('service', {
      slug: 'future-fan',
      categoryId: 'category-1',
      nameI18n: { en: 'Future fan' },
      descriptionI18n: { en: 'Planned service.' },
      lifecycleStatus: 'planned',
    });
    expect(planned.lifecycleStatus).toBe('planned');
    expect(planned.isPublished).toBe(false);
  });

  test('updates records and audit events in one transaction', async () => {
    const row = { id: 'tool-1', is_published: false, is_active: true, lifecycle_status: 'coming_soon', updated_at: '2026-01-01T00:00:00.000Z', category_slug: 'electrical' };
    mockQuery
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // BEGIN
      .mockResolvedValueOnce({ rows: [{ slug: 'electrical' }], rowCount: 1 }) // category exists
      .mockResolvedValueOnce({ rows: [row], rowCount: 1 }) // existing FOR UPDATE
      .mockResolvedValueOnce({ rows: [{ ...row, is_published: true, lifecycle_status: 'live' }], rowCount: 1 }) // UPDATE
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }) // audit
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }) // status history
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }); // COMMIT

    const result = await saveEntity('tool', {
      slug: 'drill',
      categorySlug: 'electrical',
      nameI18n: completeName,
      descriptionI18n: completeDescription,
      lifecycleStatus: 'live',
      isOperationallyAvailable: true,
    }, 'admin-1', 'tool-1');

    expect(result.is_published).toBe(true);
    expect(mockQuery.mock.calls.map(([sql]) => String(sql))).toEqual(expect.arrayContaining([
      'BEGIN',
      expect.stringContaining('SELECT is_published'),
      expect.stringContaining('UPDATE direct_catalog_tools'),
      expect.stringContaining('INSERT INTO direct_catalog_audit_events'),
      'COMMIT',
    ]));
    expect(mockQuery.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO direct_catalog_audit_events'))[1][1]).toBe('publish');
  });

  test('live parse defaults operationally available to true', () => {
    const result = parseEntity('service', {
      slug: 'fan',
      categoryId: 'category-1',
      nameI18n: completeName,
      descriptionI18n: completeDescription,
      lifecycleStatus: 'live',
    });
    expect(result.isOperationallyAvailable).toBe(true);
    expect(result.lifecycleStatus).toBe('live');
  });

  test('public service capability fields include visible/requestable/bookable', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ inventory_count: '1', category_service_count: '1', category_available_service_count: '1', category_visible_service_count: '1', id: 'cat-1', slug: 'electrical', name_i18n: { en: 'Electrical' }, icon_key: 'zap', sort_order: 1, lifecycle_status: 'live', is_active: true, is_published: true }], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [{ id: 'svc-1', category_id: 'cat-1', category_slug: 'electrical', category_lifecycle_status: 'live', category_is_active: true, slug: 'fan', name_i18n: { en: 'Fan' }, description_i18n: { en: 'Install fan.' }, price_cents: null, currency_code: 'USD', available_days: ['Monday'], lifecycle_status: 'live', is_operationally_available: true, is_bookable: false, is_active: true }], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [] });

    const catalog = await getCatalog({ locale: 'en' });
    expect(catalog.categories[0].services[0]).toEqual(expect.objectContaining({
      visible: true,
      requestable: true,
      bookable: false,
      requestable: true,
    }));
  });

  test('rejects an unknown tool category before persistence', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    await expect(saveEntity('tool', {
      slug: 'drill',
      categorySlug: 'unknown-category',
      nameI18n: completeName,
      descriptionI18n: completeDescription,
    }, 'admin-1')).rejects.toMatchObject({
      statusCode: 400,
      message: 'The selected tool category does not exist',
    });

    expect(mockQuery.mock.calls.map(([sql]) => String(sql))).toEqual([
      'BEGIN',
      'SELECT slug FROM direct_catalog_categories WHERE slug = $1 LIMIT 1',
      'ROLLBACK',
    ]);
  });

  test('falls back to manual entry when the self-hosted AI server is not configured', async () => {
    const ollamaUrl = process.env.OLLAMA_URL;
    delete process.env.OLLAMA_URL;
    // Security review F-04: an external key alone never enables AI drafts.
    process.env.OPENROUTER_API_KEY = 'ignored';
    process.env.OPENAI_API_KEY = 'ignored';
    const fetchSpy = jest.spyOn(global, 'fetch');
    try {
      await expect(createDraft('Add a service')).rejects.toMatchObject({ statusCode: 503 });
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
      delete process.env.OPENROUTER_API_KEY;
      delete process.env.OPENAI_API_KEY;
      if (ollamaUrl === undefined) delete process.env.OLLAMA_URL;
      else process.env.OLLAMA_URL = ollamaUrl;
    }
  });
});
