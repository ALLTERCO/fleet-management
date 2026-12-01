export function fileError(code: string): Error & {code: string} {
    return Object.assign(new Error(code), {code});
}
