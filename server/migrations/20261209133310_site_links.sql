-- Footer site links (D-1797): one row per public link shown in the
-- footer (social icons and app-store badges). Only rows with a URL set
-- are returned by the public read; the other five keys start with no
-- row, so an unset link is simply absent, never a placeholder. The
-- App Store row is seeded with the real listing URL; the other keys
-- are filled in from the admin Site Links page.
CREATE TABLE IF NOT EXISTS site_links (
  key TEXT PRIMARY KEY CHECK (key IN ('facebook', 'instagram', 'linkedin', 'x', 'googlePlay', 'appStore')),
  url TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL
);
INSERT INTO site_links (key, url) VALUES
  ('appStore', 'https://apps.apple.com/us/app/oxsteed-marketplace/id6784977367')
ON CONFLICT DO NOTHING;
