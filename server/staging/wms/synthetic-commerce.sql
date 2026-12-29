-- Disposable assembly-to-commerce fixture only.
ALTER TABLE business_products ADD COLUMN marketplace_product_id uuid;
ALTER TABLE business_product_inventory ADD COLUMN reserved_quantity integer DEFAULT 0;
CREATE TABLE marketplace_products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),source text,source_business_id integer,business_product_id uuid,
  is_active boolean,is_available boolean,quantity_available integer,reserved_quantity integer
);
-- Explicit country and minor-unit registry fixtures, never production seeds.
CREATE TABLE currency_minor_units(currency_code char(3) PRIMARY KEY,exponent smallint NOT NULL);
CREATE TABLE country_packs(code char(2) PRIMARY KEY,currency_code char(3) NOT NULL,status text NOT NULL);
INSERT INTO currency_minor_units VALUES('HTG',2),('USD',2);
INSERT INTO country_packs VALUES('HT','HTG','coming_soon'),('US','USD','active');
