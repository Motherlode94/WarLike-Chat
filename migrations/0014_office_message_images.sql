-- One private, validated image per message; existing records remain unchanged.
ALTER TABLE office_messages ADD COLUMN image_type TEXT CHECK (image_type IN ('image/png','image/jpeg','image/webp'));
ALTER TABLE office_messages ADD COLUMN image_data BLOB CHECK (image_data IS NULL OR (length(image_data) BETWEEN 1 AND 1048576));
