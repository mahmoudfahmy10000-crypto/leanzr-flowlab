-- The sector a factory picked when it signed up. It decides which template its first line starts
-- from. It stays null when the question was skipped, and nothing downstream invents an answer.
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS sector text;
