-- Minimal upstream tables for the disposable PostgreSQL harness only.
CREATE TABLE users(id uuid PRIMARY KEY, country text, deleted_at timestamp, is_active boolean NOT NULL DEFAULT true);
CREATE TABLE businesses(id serial PRIMARY KEY,business_name text,is_active boolean DEFAULT true,deleted_at timestamp);
CREATE TABLE warehouses(id serial PRIMARY KEY,code text,name text,country char(2),is_cold_storage boolean DEFAULT false,is_active boolean DEFAULT true);
CREATE TABLE business_products(id uuid PRIMARY KEY,business_id integer REFERENCES businesses(id),
  name text,is_active boolean DEFAULT true,deleted_at timestamp);
CREATE TABLE business_product_variants(id uuid PRIMARY KEY,product_id uuid REFERENCES business_products(id),variant_name text,sku varchar(100));
CREATE TABLE business_product_inventory(variant_id uuid PRIMARY KEY,stock_quantity integer NOT NULL);
