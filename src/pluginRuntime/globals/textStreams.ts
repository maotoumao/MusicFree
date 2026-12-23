/** 流的懒加载部分：web-streams-polyfill 加上它没有的 TextDecoderStream / TextEncoderStream */
import * as streams from 'web-streams-polyfill/ponyfill';

const { TransformStream } = streams;

class TextDecoderStream extends TransformStream<
    ArrayBuffer | ArrayBufferView,
    string
> {
    readonly encoding: string;
    readonly fatal: boolean;
    readonly ignoreBOM: boolean;

    constructor(label?: string, options?: TextDecoderOptions) {
        const decoder = new TextDecoder(label, options);
        super({
            transform(chunk, controller) {
                const text = decoder.decode(chunk, { stream: true });
                if (text) controller.enqueue(text);
            },
            flush(controller) {
                const text = decoder.decode();
                if (text) controller.enqueue(text);
            },
        });
        this.encoding = decoder.encoding;
        this.fatal = decoder.fatal;
        this.ignoreBOM = decoder.ignoreBOM;
    }
}

const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff;

class TextEncoderStream extends TransformStream<string, Uint8Array> {
    readonly encoding = 'utf-8';

    constructor() {
        const encoder = new TextEncoder();
        // 代理对可能被切在两块之间，前一半留到下一块
        let carry = '';
        super({
            transform(chunk, controller) {
                const text = carry + String(chunk);
                const cut = isHighSurrogate(text.charCodeAt(text.length - 1));
                carry = cut ? text.slice(-1) : '';
                const ready = cut ? text.slice(0, -1) : text;
                if (ready) controller.enqueue(encoder.encode(ready));
            },
            flush(controller) {
                if (carry) controller.enqueue(encoder.encode(carry));
            },
        });
    }
}

const allStreams: Record<string, unknown> = {
    ...streams,
    TextDecoderStream,
    TextEncoderStream,
};

export { allStreams };
