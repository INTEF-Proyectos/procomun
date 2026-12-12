CREATE TABLE IF NOT EXISTS legacy_area_reviews (
 resource_id text PRIMARY KEY REFERENCES resources(id) ON DELETE CASCADE,
 source text[] NOT NULL,
 area_ids text[] NOT NULL,
 reason text,
 reviewer text REFERENCES "user"(id) ON DELETE SET NULL,
 reviewed_at timestamp
);
