/**
 * 音效图标：认识的内置音效各有其图标，导入的音效与引擎新增的内置音效落到通用图标
 */
import { effectIconOf } from './effectIcon';

describe('effectIconOf', () => {
    it('null 是「无」', () => {
        expect(effectIconOf(null)).toBe('fx-none');
    });

    it('认识的内置音效按 nameKey 取图标', () => {
        expect(effectIconOf({ builtin: true, name: 'surround' })).toBe(
            'fx-surround',
        );
        expect(effectIconOf({ builtin: true, name: 'nightMode' })).toBe(
            'fx-night-mode',
        );
    });

    it('引擎新增、界面不认识的内置音效用通用图标', () => {
        expect(effectIconOf({ builtin: true, name: 'spaceEcho' })).toBe(
            'fx-generic',
        );
        expect(effectIconOf({ builtin: true, name: 'constructor' })).toBe(
            'fx-generic',
        );
    });

    it('导入的音效即使同名也用通用图标', () => {
        expect(effectIconOf({ builtin: false, name: 'surround' })).toBe(
            'fx-generic',
        );
    });
});
