/** URL / URLSearchParams：与手机一直用的 react-native-url-polyfill 同一个底层实现；不支持 blob: URL */
import { URL, URLSearchParams } from 'whatwg-url-without-unicode';

URL.canParse = (url, base) => {
    try {
        return !!new URL(url, base);
    } catch {
        return false;
    }
};

export { URL, URLSearchParams };
