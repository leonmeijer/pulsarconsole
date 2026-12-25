-- Schema of Backoffice revision 20260301_000000 for the isolated restore.
CREATE TYPE okd_environment_type AS ENUM ('demo', 'customer', 'dev_test');
CREATE TYPE okd_environment_status AS ENUM ('pending', 'provisioning', 'ready', 'failed', 'deleting');

CREATE TABLE public.okd_environments (
    id uuid PRIMARY KEY,
    name varchar(30) NOT NULL UNIQUE,
    env_type okd_environment_type NOT NULL,
    status okd_environment_status NOT NULL,
    pipeline_id integer,
    pipeline_url varchar(512),
    error_message text,
    created_by_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL
);
