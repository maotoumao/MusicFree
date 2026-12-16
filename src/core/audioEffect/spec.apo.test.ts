/**
 * spec/apo：AutoEq ParametricEQ.txt 样例 → manifest；畸形文本；spec/wav：wav 头校验
 */
import { parseApo } from './spec/apo';
import { parseManifestObject } from './spec/manifest';
import { apoPackId, contentHash } from './spec/packId';
import { checkWavHeader } from './spec/wav';

/** AutoEq 导出格式（形如 results/.../ParametricEQ.txt，Windows 换行） */
const AUTOEQ_SAMPLE = [
    'Preamp: -6.3 dB',
    'Filter 1: ON LSC Fc 105 Hz Gain 5.5 dB Q 0.70',
    'Filter 2: ON PK Fc 197 Hz Gain -2.7 dB Q 0.39',
    'Filter 3: ON PK Fc 1363 Hz Gain 2.5 dB Q 1.50',
    'Filter 4: ON PK Fc 2829 Hz Gain -1.4 dB Q 2.35',
    'Filter 5: ON PK Fc 3726 Hz Gain 2.8 dB Q 3.06',
    'Filter 6: ON PK Fc 5506 Hz Gain -3.4 dB Q 3.59',
    'Filter 7: ON PK Fc 7108 Hz Gain 2.3 dB Q 2.64',
    'Filter 8: ON PK Fc 9026 Hz Gain -2.5 dB Q 3.94',
    'Filter 9: ON HSC Fc 10000 Hz Gain -3.2 dB Q 0.70',
    'Filter 10: ON PK Fc 89 Hz Gain 0.9 dB Q 1.05',
    '',
].join('\r\n');

const PACK = { id: 'apo-test', name: 'HD 650' };

function manifestOf(text: string) {
    const r = parseApo(text, PACK);
    if (r.ok === false) {
        throw new Error(r.error);
    }
    return r.manifest;
}

describe('parseApo', () => {
    it('AutoEq 样例：preamp → gain 节点，10 个滤波器按序进一个 eq 节点', () => {
        const m = manifestOf(AUTOEQ_SAMPLE);
        expect(m).toMatchObject({
            format: 1,
            chainVersion: 1,
            id: 'apo-test',
            name: 'HD 650',
        });
        expect(m.presets).toHaveLength(1);
        const [preset] = m.presets;
        expect(preset).toMatchObject({
            id: 'eq',
            kind: 'eq',
            name: 'HD 650',
            knobs: [],
        });
        expect(preset!.nodes[0]).toEqual({
            id: 'preamp',
            type: 'gain',
            bypass: false,
            db: -6.3,
        });
        const eq = preset!.nodes[1]!;
        expect(eq.type).toBe('eq');
        if (eq.type !== 'eq') return;
        expect(eq.bands).toHaveLength(10);
        expect(eq.bands[0]).toEqual({
            filter: 'lowshelf',
            freq: 105,
            q: 0.7,
            gain: 5.5,
        });
        expect(eq.bands[1]).toEqual({
            filter: 'peaking',
            freq: 197,
            q: 0.39,
            gain: -2.7,
        });
        expect(eq.bands[8]).toEqual({
            filter: 'highshelf',
            freq: 10000,
            q: 0.7,
            gain: -3.2,
        });
    });

    it('转出的 manifest 能通过包校验', () => {
        const r = parseManifestObject(
            JSON.parse(JSON.stringify(manifestOf(AUTOEQ_SAMPLE))),
        );
        expect(r.ok === true && r.dropped).toEqual([]);
    });

    it('OFF 跳过；其它行（注释、Channel、Include、GraphicEQ）忽略；多条 Preamp 累加', () => {
        const m = manifestOf(
            [
                '# comment',
                'Channel: L',
                'Include: other.txt',
                'Preamp: -2 dB',
                'Preamp: -1.5 dB',
                'Filter 1: OFF PK Fc 100 Hz Gain 3 dB Q 1',
                'Filter: ON PK Fc 1000 Hz Gain -3 dB Q 2',
                'filter 3: on hp fc 30 hz',
                'Filter 4: ON NO Fc 50 Hz',
                'Filter 5: ON BP Fc 50 Hz Q 1',
            ].join('\n'),
        );
        expect(m.presets[0]!.nodes[0]).toMatchObject({ db: -3.5 });
        const eq = m.presets[0]!.nodes[1]!;
        expect(eq.type === 'eq' && eq.bands.map(b => b.filter)).toEqual([
            'peaking',
            'highpass',
            'notch',
        ]);
        expect(eq.type === 'eq' && eq.bands[1]!.q).toBeCloseTo(Math.SQRT1_2, 9);
    });

    it('preamp 为 0 不出 gain 节点；越界夹紧', () => {
        const m = manifestOf('Filter 1: ON PK Fc 99999 Hz Gain 40 dB Q 50');
        expect(m.presets[0]!.nodes).toHaveLength(1);
        expect(m.presets[0]!.nodes[0]).toMatchObject({
            bands: [{ freq: 20000, gain: 12, q: 10 }],
        });
    });

    it.each([
        ['空文本', ''],
        ['只有 GraphicEQ', 'GraphicEQ: 20 -1.2; 21 -1.1; 22 -1.0'],
        ['只有 Preamp', 'Preamp: -3 dB'],
        ['PK 缺 Q', 'Filter 1: ON PK Fc 100 Hz Gain 3 dB'],
        ['数值不是数', 'Filter 1: ON PK Fc abc Hz Gain 3 dB Q 1'],
    ])('%s → invalid', (_l, text) => {
        expect(parseApo(text, PACK)).toEqual({ ok: false, error: 'invalid' });
    });

    it('超过 20 个滤波器 → invalid', () => {
        const lines = Array.from(
            { length: 21 },
            (_, i) => `Filter ${i + 1}: ON PK Fc ${100 + i} Hz Gain 1 dB Q 1`,
        );
        expect(parseApo(lines.join('\n'), PACK)).toEqual({
            ok: false,
            error: 'invalid',
        });
    });

    it('超过 1000 行 / 超大文本 → tooLarge', () => {
        expect(parseApo('\n'.repeat(1000), PACK)).toEqual({
            ok: false,
            error: 'tooLarge',
        });
        expect(parseApo('x'.repeat(256 * 1024 + 1), PACK)).toEqual({
            ok: false,
            error: 'tooLarge',
        });
    });

    it('包名为空时用 id；超长截断到 64', () => {
        const r = parseApo('Filter 1: ON PK Fc 100 Hz Gain 1 dB Q 1', {
            id: 'apo-x',
            name: '  ',
        });
        expect(r.ok === true && r.manifest.name).toBe('apo-x');
        const long = parseApo('Filter 1: ON PK Fc 100 Hz Gain 1 dB Q 1', {
            id: 'apo-x',
            name: 'n'.repeat(100),
        });
        expect(long.ok === true && long.manifest.name).toHaveLength(64);
    });

    it('apoPackId 按内容稳定、符合包 id 规则', () => {
        expect(apoPackId(AUTOEQ_SAMPLE)).toBe(apoPackId(AUTOEQ_SAMPLE));
        expect(apoPackId(AUTOEQ_SAMPLE)).not.toBe(
            apoPackId(`${AUTOEQ_SAMPLE} `),
        );
        expect(apoPackId('x')).toMatch(/^apo-[0-9a-f]{8}$/);
        expect(contentHash('')).toBe('00000000');
    });
});

/** 按字段拼一个 wav 头 */
function wav(opts: {
    code?: number;
    channels?: number;
    rate?: number;
    bits?: number;
    dataBytes?: number;
    extensible?: number;
    guidTail?: number[];
    junk?: number;
    noFmt?: boolean;
}): { bytes: Uint8Array; size: number } {
    const {
        code = 1,
        channels = 2,
        rate = 48000,
        bits = 16,
        dataBytes = 48000 * 4,
        junk = 0,
    } = opts;
    const parts: number[] = [];
    const str = (s: string) => [...s].forEach(c => parts.push(c.charCodeAt(0)));
    // 小端写入（算术拆字节，免位运算）
    const le = (v: number, bytes: number) => {
        for (let i = 0; i < bytes; i += 1) {
            parts.push(Math.floor(v / 256 ** i) % 256);
        }
    };
    const u16 = (v: number) => le(v, 2);
    const u32 = (v: number) => le(v, 4);
    str('RIFF');
    u32(36 + dataBytes);
    str('WAVE');
    if (junk) {
        str('LIST');
        u32(junk);
        for (let i = 0; i < junk + (junk % 2); i += 1) parts.push(0);
    }
    if (!opts.noFmt) {
        str('fmt ');
        const ext = opts.extensible !== undefined;
        u32(ext ? 40 : 16);
        u16(ext ? 0xfffe : code);
        u16(channels);
        u32(rate);
        u32(rate * channels * (bits / 8));
        u16(channels * (bits / 8));
        u16(bits);
        if (ext) {
            u16(22);
            u16(bits);
            u32(0);
            u16(opts.extensible!);
            // KSDATAFORMAT_SUBTYPE GUID 的固定尾部（guidTail 可改坏它）
            parts.push(
                ...(opts.guidTail ?? [
                    0, 0, 0, 0, 0x10, 0, 0x80, 0, 0, 0xaa, 0, 0x38, 0x9b, 0x71,
                ]),
            );
        }
    }
    str('data');
    u32(dataBytes);
    const bytes = Uint8Array.from(parts);
    return { bytes, size: bytes.length + dataBytes };
}

describe('checkWavHeader', () => {
    it.each([
        ['PCM16 立体声 1 s', {}, 'pcm16'],
        [
            'PCM24 单声道',
            { bits: 24, channels: 1, dataBytes: 3 * 48000 },
            'pcm24',
        ],
        [
            'Float32 四声道',
            { code: 3, bits: 32, channels: 4, dataBytes: 16 * 48000 },
            'float32',
        ],
        [
            '扩展格式里的 float',
            { extensible: 3, bits: 32, dataBytes: 8 * 48000 },
            'float32',
        ],
        ['data 前有大块 LIST', { junk: 1001 }, 'pcm16'],
    ])('%s → ok', (_l, opts, format) => {
        const { bytes, size } = wav(opts);
        const r = checkWavHeader(bytes, size);
        expect(r.ok === true && r.info.format).toBe(format);
    });

    it('时长按头算：恰好 4 s 可以，超过 → tooLong', () => {
        const four = wav({ dataBytes: 4 * 48000 * 4 });
        expect(checkWavHeader(four.bytes, four.size).ok).toBe(true);
        const five = wav({ dataBytes: 5 * 48000 * 4 });
        expect(checkWavHeader(five.bytes, five.size)).toEqual({
            ok: false,
            reason: 'tooLong',
        });
    });

    it('data 声明的长度超出文件末尾（文件被截断）→ invalid', () => {
        const { bytes } = wav({ dataBytes: 0xffffffff });
        expect(checkWavHeader(bytes, bytes.length + 48000 * 4)).toEqual({
            ok: false,
            reason: 'invalid',
        });
        const whole = wav({ dataBytes: 48000 * 4 });
        expect(checkWavHeader(whole.bytes, whole.size - 1)).toEqual({
            ok: false,
            reason: 'invalid',
        });
    });

    it('扩展格式的子格式 GUID 尾部不对 → unsupported', () => {
        const { bytes, size } = wav({
            extensible: 1,
            guidTail: Array.from({ length: 14 }, () => 0),
        });
        expect(checkWavHeader(bytes, size)).toEqual({
            ok: false,
            reason: 'unsupported',
        });
    });

    it.each([
        ['8 bit', { bits: 8 }, 'unsupported'],
        ['3 声道', { channels: 3 }, 'unsupported'],
        ['采样率过低', { rate: 4000 }, 'unsupported'],
        ['采样率过高', { rate: 384000 }, 'unsupported'],
        ['μ-law', { code: 7, bits: 8 }, 'unsupported'],
        ['没有 fmt', { noFmt: true }, 'invalid'],
        ['没有数据', { dataBytes: 0 }, 'invalid'],
    ])('%s → %s', (_l, opts, reason) => {
        const { bytes, size } = wav(opts);
        expect(checkWavHeader(bytes, size)).toEqual({ ok: false, reason });
    });

    it('不是 RIFF / 截断的头 → invalid', () => {
        expect(checkWavHeader(new Uint8Array([1, 2, 3]), 3)).toEqual({
            ok: false,
            reason: 'invalid',
        });
        const { bytes } = wav({});
        expect(checkWavHeader(bytes.subarray(0, 20), 1000)).toEqual({
            ok: false,
            reason: 'invalid',
        });
        const fake = Uint8Array.from(
            [...'RIFX\0\0\0\0WAVE'].map(c => c.charCodeAt(0)),
        );
        expect(checkWavHeader(fake, 12)).toEqual({
            ok: false,
            reason: 'invalid',
        });
    });
});
