CREATE TABLE IF NOT EXISTS public.accounts (
    id          bigserial PRIMARY KEY,
    owner_name  text NOT NULL,
    balance     numeric(12,2) NOT NULL DEFAULT 0
);

CREATE TABLE public.transfers (
    id          bigserial PRIMARY KEY,
    from_id     bigint NOT NULL REFERENCES public.accounts (id),
    to_id       bigint NOT NULL REFERENCES accounts(id),
    amount      numeric(12,2) NOT NULL
);

CREATE INDEX idx_transfers_from ON public.transfers USING btree (from_id);

CREATE FUNCTION public.apply_transfer(p_id bigint) RETURNS void AS $$
DECLARE
    t transfers%ROWTYPE;
BEGIN
    SELECT * INTO t FROM transfers WHERE id = p_id;
    UPDATE accounts SET balance = balance - t.amount WHERE id = t.from_id;
    UPDATE accounts SET balance = balance + t.amount WHERE id = t.to_id;
    PERFORM write_audit(p_id);
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION write_audit(p_id bigint) RETURNS void
LANGUAGE sql AS $body$
    INSERT INTO audit_trail (transfer_id) VALUES (p_id);
$body$;

CREATE FUNCTION touch_account() RETURNS trigger AS $$
BEGIN
    NEW.balance := NEW.balance;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_touch BEFORE UPDATE ON accounts FOR EACH ROW EXECUTE FUNCTION touch_account();

CREATE VIEW account_totals AS SELECT owner_name, sum(balance) FROM accounts GROUP BY owner_name;
