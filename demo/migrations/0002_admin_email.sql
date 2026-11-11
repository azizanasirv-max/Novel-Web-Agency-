-- Align the isolated demo administrator with the agency account email.
UPDATE users SET email = 'aziza.nasir.v@gmail.com' WHERE id = 'demo-admin' AND role = 'admin';
