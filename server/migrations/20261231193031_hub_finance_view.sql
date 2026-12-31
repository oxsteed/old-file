-- Restricted warehouse role may inspect only funding state, not journal identities.
CREATE VIEW hub_ops_rental_funding AS
 SELECT reservation_id,custody_id,payer_user_id,amount_minor,currency_code,state FROM hub_rental_funding;
REVOKE ALL ON hub_ops_rental_funding FROM PUBLIC;
