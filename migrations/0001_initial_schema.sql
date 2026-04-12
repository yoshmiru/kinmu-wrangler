-- Create Clients table
CREATE TABLE IF NOT EXISTS clients (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    hourly_rate REAL NOT NULL,
    closing_day INTEGER NOT NULL DEFAULT 31 -- Default to end of month
);

-- Create WorkEntries table
CREATE TABLE IF NOT EXISTS work_entries (
    id TEXT PRIMARY KEY,
    client_id TEXT NOT NULL,
    work_date TEXT NOT NULL, -- YYYY-MM-DD
    start_time TEXT NOT NULL, -- HH:MM
    end_time TEXT NOT NULL, -- HH:MM
    break_hours REAL NOT NULL DEFAULT 0.0,
    description TEXT,
    FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE
);
