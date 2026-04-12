-- Disable foreign key checks for import, then re-enable
PRAGMA foreign_keys = OFF;

-- Clear existing data (optional, but good for sample imports)
DELETE FROM work_entries;
DELETE FROM clients;

-- Sample Clients
INSERT INTO clients (id, name, hourly_rate, closing_day) VALUES
('client-a-uuid', 'Sample Client A', 5000.0, 20),
('client-b-uuid', 'Sample Client B', 7500.0, 31);

-- Sample Work Entries for Client A
INSERT INTO work_entries (id, client_id, work_date, start_time, end_time, break_hours, description) VALUES
('work-a1-uuid', 'client-a-uuid', '2026-04-01', '09:00', '17:00', 1.0, 'Project X - Design Phase'),
('work-a2-uuid', 'client-a-uuid', '2026-04-02', '10:00', '18:30', 0.5, 'Project X - Development'),
('work-a3-uuid', 'client-a-uuid', '2026-04-03', '09:30', '16:00', 0.0, 'Project X - Meeting');

-- Sample Work Entries for Client B
INSERT INTO work_entries (id, client_id, work_date, start_time, end_time, break_hours, description) VALUES
('work-b1-uuid', 'client-b-uuid', '2026-04-05', '13:00', '21:00', 1.0, 'Consulting - Phase 1'),
('work-b2-uuid', 'client-b-uuid', '2026-04-06', '08:00', '16:00', 0.5, 'Consulting - Reporting');

-- Re-enable foreign key checks
PRAGMA foreign_keys = ON;
