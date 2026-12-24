UPDATE users SET is_global_admin = TRUE;
INSERT INTO notification_channels (id, name, channel_type, config_encrypted, created_by_id)
SELECT gen_random_uuid(), 'Alerts', 'webhook', 'fixture-channel-ciphertext', id FROM users;
INSERT INTO permissions (id, action, resource_level) VALUES (gen_random_uuid(), 'read', 'topic');
INSERT INTO roles (id, environment_id, name) SELECT gen_random_uuid(), id, 'fixture-reader' FROM environments;
INSERT INTO role_permissions (id, role_id, permission_id, resource_pattern)
SELECT gen_random_uuid(), r.id, p.id, 'public/default/*' FROM roles r CROSS JOIN permissions p;
INSERT INTO user_roles (id, user_id, role_id, assigned_by)
SELECT gen_random_uuid(), u.id, r.id, u.id FROM users u CROSS JOIN roles r;
INSERT INTO api_tokens (id, user_id, name, token_hash, token_prefix, scopes)
SELECT gen_random_uuid(), id, 'Test', 'fixture-hash', 'fixture', ARRAY['read'] FROM users;
INSERT INTO sessions (id, user_id, access_token_hash, expires_at, is_revoked)
SELECT gen_random_uuid(), id, 'fixture-session', now() + interval '1 hour', true FROM users;
INSERT INTO oidc_providers (id, environment_id, issuer_url, client_id, group_role_mappings, admin_groups)
SELECT gen_random_uuid(), id, 'https://example.invalid', 'test', '{"readers":"fixture-reader"}', ARRAY['administrators'] FROM environments;
INSERT INTO notification_deliveries (id, notification_id, channel_id)
SELECT gen_random_uuid(), n.id, c.id FROM notifications n CROSS JOIN notification_channels c;
INSERT INTO subscription_stats (id, environment_id, tenant, namespace, topic, subscription, msg_backlog)
SELECT gen_random_uuid(), id, 'public', 'default', 'events', 's1', 42 FROM environments;
INSERT INTO broker_stats (id, environment_id, broker_url) SELECT gen_random_uuid(), id, 'http://example.invalid' FROM environments;
INSERT INTO aggregations (id, environment_id, aggregation_type, aggregation_key)
SELECT gen_random_uuid(), id, 'tenant', 'public' FROM environments;
INSERT INTO audit_events (id, action, resource_type, resource_id, status, user_id, user_email)
SELECT gen_random_uuid(), 'read', 'topic', 'events', 'success', id::text, email FROM users;
