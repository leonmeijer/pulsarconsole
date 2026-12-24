INSERT INTO users (id, email, subject, issuer, display_name)
VALUES (gen_random_uuid(), 'fixture@example.invalid', 'test', 'test', 'Zoë');
INSERT INTO environments (id, name, admin_url, auth_mode, token_encrypted, is_active)
VALUES (gen_random_uuid(), 'Local', 'http://example.invalid', 'token', 'fixture-ciphertext', true);
INSERT INTO topic_stats (id, environment_id, tenant, namespace, topic, backlog_size)
SELECT gen_random_uuid(), id, 'public', 'default', 'events', 9007199254740993 FROM environments;
INSERT INTO notifications (id, type, severity, title, message, extra_data)
VALUES (gen_random_uuid(), 'test', 'info', 'test', E'line 1\nline 2', '{"tags":["one","two"]}');
CREATE SEQUENCE test_sequence START 41;
SELECT nextval('test_sequence');
