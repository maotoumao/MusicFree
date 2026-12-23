declare module 'buffer/' {
    export { Buffer } from 'buffer';
}
declare module '@ungap/structured-clone' {
    const structuredClone: (value: unknown) => unknown;
    export default structuredClone;
}
declare module 'whatwg-url-without-unicode' {
    export const URL: typeof globalThis.URL;
    export const URLSearchParams: typeof globalThis.URLSearchParams;
}
/** 构建时生成：把 webdav 包成函数，每次调用重新求值并绑定传入的 fetch */
declare module 'mf:webdav-factory';
declare module 'axios/dist/browser/axios.cjs';
declare const require: (name: string) => any;
