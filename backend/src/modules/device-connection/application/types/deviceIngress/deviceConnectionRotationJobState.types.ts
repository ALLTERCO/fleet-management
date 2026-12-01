export type RotationJobState =
    | 'queued'
    | 'sent'
    | 'waiting'
    | 'finalized'
    | 'failed'
    | 'cancelled';

export type RotationJobErrorCode =
    | 'offline'
    | 'not_applied'
    | 'send_failed'
    | 'cancelled_by_operator'
    | 'session_unproven';
