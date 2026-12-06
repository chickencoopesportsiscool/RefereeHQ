-- Live payment records track real organization activity. Demo seed data explicitly
-- remains simulated; new records created by the application are not labeled as demo.
ALTER TABLE payments ALTER COLUMN is_simulated SET DEFAULT false;
