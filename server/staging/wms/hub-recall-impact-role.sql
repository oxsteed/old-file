-- STAGED ONLY: separate role/activation approval. Execute-only; no base
-- table/party/contact grants or role membership.
GRANT EXECUTE ON FUNCTION public.hub_recall_impact(uuid,uuid,uuid,text) TO oxsteed_hub_operator;
