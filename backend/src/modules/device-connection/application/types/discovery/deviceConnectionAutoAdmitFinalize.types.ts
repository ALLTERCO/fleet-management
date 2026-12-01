// 'refused': row DENIED, untouched. 'failed': nothing admitted. Both keep intent for retry
export type AutoAdmitBindResult = 'bound' | 'refused' | 'failed';
