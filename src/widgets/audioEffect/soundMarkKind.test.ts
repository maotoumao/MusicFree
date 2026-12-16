/**
 * 小图种类：认识的内置音效各有其图，音效包与引擎新增的内置音效落到通用图
 */
import { soundMarkKindOf } from './soundMarkKind';

describe('soundMarkKindOf', () => {
    it('null 是「无」', () => {
        expect(soundMarkKindOf(null)).toBe('none');
    });

    it('认识的内置音效按 nameKey 取图', () => {
        expect(soundMarkKindOf({ builtin: true, name: 'surround' })).toBe(
            'surround',
        );
    });

    it('引擎新增、界面不认识的内置音效用通用图', () => {
        expect(soundMarkKindOf({ builtin: true, name: 'spaceEcho' })).toBe(
            'generic',
        );
        expect(soundMarkKindOf({ builtin: true, name: 'constructor' })).toBe(
            'generic',
        );
    });

    it('音效包里的预设即使同名也用通用图', () => {
        expect(soundMarkKindOf({ builtin: false, name: 'surround' })).toBe(
            'generic',
        );
    });
});
