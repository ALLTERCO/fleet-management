// Ids are Zitadel ids (digits) or, in dev mode, the login name; no slash, no leading dot.
const USER_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._@-]{0,127}$/;

const USERNAME_PATTERN = /^[a-zA-Z0-9@._-]+$/;

export function isValidPictureUserId(userId: string): boolean {
    return USER_ID_PATTERN.test(userId) && !userId.includes('..');
}

// Old flat files are named by username.
export function isValidPictureUsername(username: string): boolean {
    return USERNAME_PATTERN.test(username) && !username.includes('..');
}
