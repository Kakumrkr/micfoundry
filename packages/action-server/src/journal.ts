import { ActionRequestError, UnknownRequestError } from "./errors.js";
import { DatabaseSync } from "node:sqlite";

export type Status =
  | "pending"
  | "running"
  | "done"
  | "failed"
  | "unknown"
  | "cancelled";
export type UndoStatus =
  | "unavailable"
  | "available"
  | "running"
  | "done"
  | "failed"
  | "unknown"
  | "expired";

interface Row {
  request: string;
  proposal: string;
  action: string;
  input: string;
  source_digest: string | null;
  read_back: string | null;
  preview: string | null;
  confirmation: "required" | "none";
  status: Status;
  result: string | null;
  receipt: string | null;
  undo: UndoStatus;
  deadline: number | null;
}

export interface AuditEvent {
  sequence: number;
  time: number;
  proposal: string;
  action: string;
  event: string;
}

function checkKey(request: string) {
  if (
    typeof request !== "string" ||
    !request.trim() ||
    request.includes("\0") ||
    Buffer.from(request).toString() !== request
  ) {
    throw new ActionRequestError("Expected a nonempty UTF-8 request key");
  }
}

// Each file belongs to one host-authenticated principal. Mutating handlers run outside transactions.
export class Journal {
  readonly db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS requests (
        request TEXT PRIMARY KEY, proposal TEXT NOT NULL UNIQUE, action TEXT NOT NULL,
        input TEXT NOT NULL, confirmation TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
        result TEXT, receipt TEXT, undo TEXT NOT NULL DEFAULT 'unavailable', deadline INTEGER,
        source_digest TEXT, read_back TEXT, preview TEXT
      ) STRICT;
      CREATE TABLE IF NOT EXISTS events (
        sequence INTEGER PRIMARY KEY, request TEXT NOT NULL REFERENCES requests(request),
        time INTEGER NOT NULL, proposal TEXT NOT NULL, action TEXT NOT NULL, event TEXT NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS events_by_request ON events(request, sequence);
    `);
    const columns = () => this.db.prepare("PRAGMA table_info(requests)")
      .all().map(({ name }) => name);
    if (!columns().includes("preview")) {
      this.atomic(() => {
        const existing = columns();
        for (const column of ["source_digest", "read_back", "preview"])
          if (!existing.includes(column))
            this.db.exec(`ALTER TABLE requests ADD COLUMN ${column} TEXT`);
      });
    }
  }

  atomic<T>(operation: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = operation();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  find(request: string) {
    checkKey(request);
    return this.db
      .prepare("SELECT * FROM requests WHERE request = ?")
      .get(request) as Row | undefined;
  }

  get(request: string) {
    const row = this.find(request);
    if (!row) throw new UnknownRequestError("Unknown request");
    return row;
  }

  exact(request: string, proposal: string) {
    const row = this.get(request);
    if (row.proposal !== proposal) throw new ActionRequestError("Stale proposal");
    return row;
  }

  record(request: string, event: string) {
    this.db
      .prepare(`INSERT INTO events(request, time, proposal, action, event)
      SELECT request, ?, proposal, action, ? FROM requests WHERE request = ?`)
      .run(Date.now(), event, request);
  }

  audit(request: string) {
    checkKey(request);
    return this.db
      .prepare(`SELECT sequence, time, proposal, action, event
      FROM events WHERE request = ? ORDER BY sequence`)
      .all(request) as unknown as AuditEvent[];
  }
}
