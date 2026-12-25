const legalLocaleLoaders = {
  en: () => Promise.all([
    import('../locales/terms/en.content.json'),
    import('../locales/privacy/en.content.json'),
  ]),
  es: () => Promise.all([
    import('../locales/terms/es.content.json'),
    import('../locales/privacy/es.content.json'),
  ]),
  fr: () => Promise.all([
    import('../locales/terms/fr.content.json'),
    import('../locales/privacy/fr.content.json'),
  ]),
  ht: () => Promise.all([
    import('../locales/terms/ht.content.json'),
    import('../locales/privacy/ht.content.json'),
  ]),
  ar: () => Promise.all([
    import('../locales/terms/ar.content.json'),
    import('../locales/privacy/ar.content.json'),
  ]),
  ko: () => Promise.all([
    import('../locales/terms/ko.content.json'),
    import('../locales/privacy/ko.content.json'),
  ]),
  zh: () => Promise.all([
    import('../locales/terms/zh.content.json'),
    import('../locales/privacy/zh.content.json'),
  ]),
  sw: () => Promise.all([
    import('../locales/terms/sw.content.json'),
    import('../locales/privacy/sw.content.json'),
  ]),
  pt: () => Promise.all([
    import('../locales/terms/pt.content.json'),
    import('../locales/privacy/pt.content.json'),
  ]),
  hi: () => Promise.all([
    import('../locales/terms/hi.content.json'),
    import('../locales/privacy/hi.content.json'),
  ]),
  vi: () => Promise.all([
    import('../locales/terms/vi.content.json'),
    import('../locales/privacy/vi.content.json'),
  ]),
  ru: () => Promise.all([
    import('../locales/terms/ru.content.json'),
    import('../locales/privacy/ru.content.json'),
  ]),
  ja: () => Promise.all([
    import('../locales/terms/ja.content.json'),
    import('../locales/privacy/ja.content.json'),
  ]),
  de: () => Promise.all([
    import('../locales/terms/de.content.json'),
    import('../locales/privacy/de.content.json'),
  ]),
  id: () => Promise.all([
    import('../locales/terms/id.content.json'),
    import('../locales/privacy/id.content.json'),
  ]),
  ur: () => Promise.all([
    import('../locales/terms/ur.content.json'),
    import('../locales/privacy/ur.content.json'),
  ]),
  bn: () => Promise.all([
    import('../locales/terms/bn.content.json'),
    import('../locales/privacy/bn.content.json'),
  ]),
  it: () => Promise.all([
    import('../locales/terms/it.content.json'),
    import('../locales/privacy/it.content.json'),
  ]),
  tr: () => Promise.all([
    import('../locales/terms/tr.content.json'),
    import('../locales/privacy/tr.content.json'),
  ]),
  th: () => Promise.all([
    import('../locales/terms/th.content.json'),
    import('../locales/privacy/th.content.json'),
  ]),
};

export default legalLocaleLoaders;
