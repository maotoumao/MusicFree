declare module 'buffer/' {
    export { Buffer } from 'buffer';
}
declare module '@ungap/structured-clone' {
    const structuredClone: (value: unknown) => unknown;
    export default structuredClone;
}
declare module 'whatwg-url-without-unicode' {
    export const URL: typeof globalThis.URL & {
        canParse(url: string, base?: string): boolean;
    };
    export const URLSearchParams: typeof globalThis.URLSearchParams;
}
/** 构建时生成：把库包成函数，用传入的网络 API 求值 */
declare module 'mf:webdav-factory';
declare module 'mf:axios-factory';
declare const require: (name: string) => any;
