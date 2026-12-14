const fs = require('fs');
const path = require('path');

const repositoryRoot = path.resolve(__dirname, '../..');

// 2026-12-13 dark-background audit: the unlayered critical shell in
// client/index.html set a near-white body background with no dark
// variant, beating the @layer base token rule in index.css and leaving
// dark-mode pages that rely on the body background unreadable. These
// guards pin the dark variant and the page-root token backgrounds.
describe('dark critical shell', () => {
  const indexHtml = fs.readFileSync(path.join(repositoryRoot, 'client/index.html'), 'utf8');
  const shell = indexHtml.match(/<style id="oxsteed-critical-shell">([\s\S]*?)<\/style>/)[1];

  test('critical shell paints a dark html and body background in dark theme', () => {
    expect(shell).toMatch(/html\[data-theme="dark"\]\s*\{\s*background:\s*#0a0f1a;/);
    expect(shell).toMatch(
      /html\[data-theme="dark"\] body\s*\{\s*background:\s*#0a0f1a;\s*color:\s*#f1f5f9;/,
    );
  });

  test('critical shell light values are unchanged', () => {
    expect(shell).toMatch(/html\[data-theme="light"\] body\s*\{\s*background:\s*#f8fafc;\s*color:\s*#0f172a;/);
  });

  test('dark shell values match the index.css dark tokens', () => {
    const indexCss = fs.readFileSync(path.join(repositoryRoot, 'client/src/index.css'), 'utf8');
    expect(indexCss).toMatch(/--color-bg:\s*#0a0f1a;/);
    expect(indexCss).toMatch(/--color-text:\s*#f1f5f9;/);
  });

  test('settings page uses the painted sp-page shell class, not undefined sp-bg', () => {
    const settings = fs.readFileSync(
      path.join(repositoryRoot, 'client/src/pages/SettingsPage.jsx'),
      'utf8',
    );
    expect(settings).not.toContain('sp-bg');
    expect(settings).toContain('sp-page');
  });

  test.each([
    ['client/src/styles/Dashboard.css', '.dashboard-page'],
    ['client/src/pages/MyBookingsPage.css', '.my-bookings-container'],
    ['client/src/pages/LearnModePage.css', '.lrn-page'],
    ['client/src/pages/ReceiptsPage.css', '.receipts-container'],
  ])('%s page root paints the theme background token', (file, selector) => {
    const css = fs.readFileSync(path.join(repositoryRoot, file), 'utf8');
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    expect(css).toMatch(new RegExp(`${escaped}\\s*\\{[^}]*background:\\s*var\\(--color-bg\\);`));
  });
});
