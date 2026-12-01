import type {RememberScope} from '../types/aiAssistantMcpElicit.types';

export function capRemember(
    chosen: Exclude<RememberScope, 'none'>,
    longest: 'ttl' | 'forever'
): 'ttl' | 'forever' {
    return chosen === 'forever' && longest === 'forever' ? 'forever' : 'ttl';
}
