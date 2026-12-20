-- Keep only the newest position for each note. AUTOINCREMENT prevents reusing
-- a cursor when the most recently changed note is updated again.
CREATE TABLE note_changes (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE
) STRICT;

INSERT INTO note_changes (id) SELECT id FROM notes ORDER BY id;

CREATE TRIGGER track_note_insert AFTER INSERT ON notes
BEGIN
  INSERT INTO note_changes (id) VALUES (NEW.id);
END;

CREATE TRIGGER track_note_update AFTER UPDATE ON notes
BEGIN
  DELETE FROM note_changes WHERE id = NEW.id;
  INSERT INTO note_changes (id) VALUES (NEW.id);
END;
