--------------UP
ALTER TABLE organization.device_ingress_rotation_job
    VALIDATE CONSTRAINT device_ingress_rotation_job_error_code_check;

--------------DOWN
-- Validation is not undone; the constraint stays enforced either way.
SELECT 1;
