CREATE TABLE notes (
  id TEXT PRIMARY KEY NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  pinned INTEGER NOT NULL CHECK (pinned IN (0,1)),
  created INTEGER NOT NULL,
  edited INTEGER NOT NULL,
  deletedAt INTEGER,
  version INTEGER NOT NULL CHECK (version > 0)
) STRICT;
