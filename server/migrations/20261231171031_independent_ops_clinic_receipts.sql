CREATE TABLE IF NOT EXISTS clinic_mutation_receipts (
 clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
 operation_id UUID NOT NULL,
 actor_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 kind TEXT NOT NULL CHECK (kind IN ('receive','prescription','appointment')),
 request_hash TEXT NOT NULL,
 result_id UUID,
 PRIMARY KEY(clinic_id,operation_id)
);
