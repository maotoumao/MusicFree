import { TurboModuleRegistry, type TurboModule } from 'react-native';

export interface Spec extends TurboModule {
    /** 开关：关掉时原生立即还原会话元数据并清除歌词键 */
    setEnabled(enabled: boolean): void;
    /**
     * 当前曲（platform + id）的当前句；line 为 null 表示此刻无可显示的行
     * 按换句推送、fire-and-forget；原生只对身份相同的当前曲生效
     */
    setLine(platform: string, id: string, line: string | null): void;
}

// Android-only：用 get（iOS 无此模块，getEnforcing 在 import 期即抛）
export default TurboModuleRegistry.get<Spec>('NativeSessionLyric');
