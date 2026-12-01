export function unhandledError(error: Error) {
    console.error('Plugins Uncaught Error err=[%s]', String(error));
    console.error(error);
}
