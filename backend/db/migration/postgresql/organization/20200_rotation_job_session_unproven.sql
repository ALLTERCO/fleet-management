--------------UP
-- A rotation is refused when the live socket never proved itself with a
-- credential; the job reports that cause instead of "offline".
ALTER TABLE organization.device_ingress_rotation_job
    DROP CONSTRAINT IF EXISTS device_ingress_rotation_job_error_code_check;
ALTER TABLE organization.device_ingress_rotation_job
    ADD CONSTRAINT device_ingress_rotation_job_error_code_check CHECK (
        error_code IS NULL OR error_code IN
        ('offline', 'not_applied', 'send_failed', 'cancelled_by_operator',
         'session_unproven')
    ) NOT VALID;

--------------DOWN
ALTER TABLE organization.device_ingress_rotation_job
    DROP CONSTRAINT IF EXISTS device_ingress_rotation_job_error_code_check;
ALTER TABLE organization.device_ingress_rotation_job
    ADD CONSTRAINT device_ingress_rotation_job_error_code_check CHECK (
        error_code IS NULL OR error_code IN
        ('offline', 'not_applied', 'send_failed', 'cancelled_by_operator')
    ) NOT VALID;
